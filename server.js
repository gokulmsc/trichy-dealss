
require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const session = require("express-session");
const { pool, testConnection } = require("./db");

const app = express();
const PORT = Number(process.env.PORT || 3000);

const uploadDir = path.join(__dirname, "uploads");

if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(session({
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: false,
    maxAge: 1000 * 60 * 60 * 8
  }
}));

app.use("/uploads", express.static(uploadDir));
app.use(express.static(path.join(__dirname, "public")));

// IMAGE UPLOAD SETTINGS

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),

  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${crypto.randomUUID()}${ext}`);
  }
});

const imageUpload = multer({
  storage,
  limits: {
    files: 3,
    fileSize: 5 * 1024 * 1024
  },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp"];

    if (!allowed.includes(file.mimetype)) {
      return cb(new Error("Only JPG, PNG and WEBP images are allowed."));
    }

    cb(null, true);
  }
});

// COMMON FUNCTIONS

function requireSeller(req, res, next) {
  if (!req.session.seller) {
    return res.status(401).json({
      success: false,
      message: "Please login as a seller."
    });
  }

  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.admin) {
    return res.status(401).json({
      success: false,
      message: "Admin login required."
    });
  }

  next();
}

function cleanText(value, max = 1000) {
  return String(value || "").trim().slice(0, max);
}

function removeUploadedFiles(files) {
  (files || []).forEach(file => {
    if (file.path && fs.existsSync(file.path)) {
      fs.unlinkSync(file.path);
    }
  });
}

function removeOldImages(images) {
  (images || []).forEach(image => {
    const fullPath = path.join(
      uploadDir,
      path.basename(image.image_path)
    );

    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  });
}

function validProductDetails(body) {
  const allowedCategories = [
    "Cars",
    "Bikes",
    "Mobiles",
    "Electronics",
    "Furniture",
    "Home Appliances",
    "Laptops",
    "Others"
  ];

  const name = cleanText(body.product_name, 150);
  const category = cleanText(body.category, 50);
  const price = Number(body.price);
  const condition = body.product_condition;
  const description = cleanText(body.description, 3000);

  if (
    !name ||
    !allowedCategories.includes(category) ||
    !Number.isFinite(price) ||
    price <= 0 ||
    !["New", "Used"].includes(condition)
  ) {
    return null;
  }

  return {
    name,
    category,
    price,
    condition,
    description
  };
}

// HEALTH CHECK

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      success: true,
      message: "TRICHY DEALSS API and MySQL are running."
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Database connection failed."
    });
  }
});

// SELLER REGISTRATION

app.post("/api/sellers/register", async (req, res) => {
  try {
    const name = cleanText(req.body.seller_name, 100);
    const email = cleanText(req.body.email, 150).toLowerCase();
    const password = String(req.body.password || "");

    if (!name || !email.includes("@") || password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Enter your name, valid email and password (at least 8 characters)."
      });
    }

    const [existing] = await pool.query(
      "SELECT seller_id FROM sellers WHERE email = ?",
      [email]
    );

    if (existing.length) {
      return res.status(409).json({
        success: false,
        message: "This email is already registered."
      });
    }

    const hash = await bcrypt.hash(password, 12);

    const [result] = await pool.query(
      "INSERT INTO sellers (seller_name,email,password_hash) VALUES (?,?,?)",
      [name, email, hash]
    );

    req.session.seller = {
      id: result.insertId,
      name,
      email
    };

    res.json({
      success: true,
      message: "Registration successful.",
      seller: req.session.seller
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Could not register right now."
    });
  }
});

// SELLER LOGIN

app.post("/api/sellers/login", async (req, res) => {
  try {
    const email = cleanText(req.body.email, 150).toLowerCase();
    const password = String(req.body.password || "");

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Please enter email and password."
      });
    }

    // Check all records for this email because older duplicate records
    // may exist. Skip records that do not have a password hash.
    const [rows] = await pool.query(
      "SELECT * FROM sellers WHERE email = ? ORDER BY seller_id DESC",
      [email]
    );

    let matchedSeller = null;

    for (const seller of rows) {
      if (!seller.password_hash) {
        continue;
      }

      const isMatch = await bcrypt.compare(password, seller.password_hash);

      if (isMatch) {
        matchedSeller = seller;
        break;
      }
    }

    if (!matchedSeller) {
      return res.status(401).json({
        success: false,
        message: "Email or password is incorrect."
      });
    }

    req.session.seller = {
      id: matchedSeller.seller_id,
      name: matchedSeller.seller_name,
      email: matchedSeller.email
    };

    res.json({
      success: true,
      message: "Login successful.",
      seller: req.session.seller
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Login failed."
    });
  }
});

// CURRENT USER

app.get("/api/me", (req, res) => {
  res.json({
    seller: req.session.seller || null,
    admin: req.session.admin || null
  });
});

// LOGOUT

app.post("/api/logout", (req, res) => {
  req.session.destroy(() => {
    res.json({
      success: true,
      message: "Logged out."
    });
  });
});

// PUBLIC APPROVED PRODUCTS

app.get("/api/products", async (req, res) => {
  try {
    const search = `%${cleanText(req.query.search, 100)}%`;
    const category = cleanText(req.query.category, 50);

    let sql = `
      SELECT
        p.product_id,
        p.product_code,
        p.product_name,
        p.category,
        p.price,
        p.product_condition,
        p.description,
        p.created_at,
        (
          SELECT pi.image_path
          FROM product_images pi
          WHERE pi.product_id = p.product_id
          ORDER BY pi.image_id
          LIMIT 1
        ) AS image_path
      FROM products p
      WHERE p.approval_status = 'Approved'
      AND (p.product_name LIKE ? OR p.description LIKE ?)
    `;

    const params = [search, search];

    if (category) {
      sql += " AND p.category = ?";
      params.push(category);
    }

    sql += " ORDER BY p.created_at DESC";

    const [rows] = await pool.query(sql, params);

    res.json({
      success: true,
      products: rows
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Unable to load products."
    });
  }
});

// SINGLE PRODUCT DETAILS

app.get("/api/products/:id", async (req, res) => {
  try {
    const productId = Number(req.params.id);

    const [rows] = await pool.query(
      `SELECT
        product_id,
        product_code,
        product_name,
        category,
        price,
        product_condition,
        description,
        created_at
       FROM products
       WHERE product_id = ?
       AND approval_status = 'Approved'`,
      [productId]
    );

    if (!rows.length) {
      return res.status(404).json({
        success: false,
        message: "Product not found."
      });
    }

    const [images] = await pool.query(
      `SELECT
        pi.image_id,
        CONCAT('/api/product-images/', pi.image_id) AS image_url
       FROM product_images pi
       JOIN products p ON p.product_id = pi.product_id
       WHERE pi.product_id = ?
       AND p.approval_status = 'Approved'
       ORDER BY pi.image_id`,
      [productId]
    );

    res.json({
      success: true,
      product: {
        ...rows[0],
        images
      }
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Unable to load product."
    });
  }
});

// SECURE PRODUCT IMAGE

app.get("/api/product-images/:imageId", async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT pi.image_path
       FROM product_images pi
       JOIN products p ON p.product_id = pi.product_id
       WHERE pi.image_id = ?
       AND p.approval_status = 'Approved'`,
      [Number(req.params.imageId)]
    );

    if (!rows.length) {
      return res.sendStatus(404);
    }

    const fullPath = path.join(
      uploadDir,
      path.basename(rows[0].image_path)
    );

    if (!fs.existsSync(fullPath)) {
      return res.sendStatus(404);
    }

    res.sendFile(fullPath);

  } catch (error) {
    console.error(error);
    res.sendStatus(500);
  }
});

// SELLER PRODUCT UPLOAD

app.post(
  "/api/products",
  requireSeller,
  imageUpload.array("images", 3),
  async (req, res) => {
    const files = req.files || [];
    let connection;

    try {
      const details = validProductDetails(req.body);

      if (!details) {
        removeUploadedFiles(files);

        return res.status(400).json({
          success: false,
          message: "Please complete all required product fields correctly."
        });
      }

      connection = await pool.getConnection();
      await connection.beginTransaction();

      const productCode = `TD${Date.now().toString().slice(-8)}`;

      const [result] = await connection.query(
        `INSERT INTO products
          (product_code,seller_id,product_name,category,price,product_condition,description,approval_status)
         VALUES (?,?,?,?,?,?,?,'Pending')`,
        [
          productCode,
          req.session.seller.id,
          details.name,
          details.category,
          details.price,
          details.condition,
          details.description
        ]
      );

      for (const file of files) {
        await connection.query(
          "INSERT INTO product_images (product_id,image_path) VALUES (?,?)",
          [result.insertId, file.filename]
        );
      }

      await connection.commit();

      res.json({
        success: true,
        message: "Product submitted. It will appear after admin approval.",
        product_id: result.insertId,
        status: "Pending"
      });

    } catch (error) {
      if (connection) await connection.rollback();

      removeUploadedFiles(files);

      console.error(error);

      res.status(500).json({
        success: false,
        message: "Product upload failed."
      });

    } finally {
      if (connection) connection.release();
    }
  }
);

// SELLER'S PRODUCTS

app.get("/api/my-products", requireSeller, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT
        product_id,
        product_name,
        category,
        price,
        product_condition,
        description,
        approval_status,
        created_at
       FROM products
       WHERE seller_id = ?
       ORDER BY created_at DESC`,
      [req.session.seller.id]
    );

    res.json({
      success: true,
      products: rows
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Unable to load your products."
    });
  }
});

// SELLER EDIT PRODUCT

app.put(
  "/api/my-products/:id",
  requireSeller,
  imageUpload.array("images", 3),
  async (req, res) => {
    const files = req.files || [];
    let connection;
    let oldImages = [];

    try {
      const productId = Number(req.params.id);
      const details = validProductDetails(req.body);

      if (
        !Number.isInteger(productId) ||
        productId <= 0 ||
        !details
      ) {
        removeUploadedFiles(files);

        return res.status(400).json({
          success: false,
          message: "Please enter valid product details."
        });
      }

      connection = await pool.getConnection();
      await connection.beginTransaction();

      const [products] = await connection.query(
        `SELECT product_id
         FROM products
         WHERE product_id = ? AND seller_id = ?`,
        [productId, req.session.seller.id]
      );

      if (!products.length) {
        await connection.rollback();
        removeUploadedFiles(files);

        return res.status(404).json({
          success: false,
          message: "Product not found."
        });
      }

      await connection.query(
        `UPDATE products
         SET product_name = ?,
             category = ?,
             price = ?,
             product_condition = ?,
             description = ?,
             approval_status = 'Pending'
         WHERE product_id = ? AND seller_id = ?`,
        [
          details.name,
          details.category,
          details.price,
          details.condition,
          details.description,
          productId,
          req.session.seller.id
        ]
      );

      if (files.length > 0) {
        const [images] = await connection.query(
          "SELECT image_path FROM product_images WHERE product_id = ?",
          [productId]
        );

        oldImages = images;

        await connection.query(
          "DELETE FROM product_images WHERE product_id = ?",
          [productId]
        );

        for (const file of files) {
          await connection.query(
            "INSERT INTO product_images (product_id,image_path) VALUES (?,?)",
            [productId, file.filename]
          );
        }
      }

      await connection.commit();

      removeOldImages(oldImages);

      res.json({
        success: true,
        message: "Product updated. It is waiting for admin approval."
      });

    } catch (error) {
      if (connection) await connection.rollback();

      removeUploadedFiles(files);

      console.error(error);

      res.status(500).json({
        success: false,
        message: "Unable to update product."
      });

    } finally {
      if (connection) connection.release();
    }
  }
);

// SELLER DELETE PRODUCT

app.delete(
  "/api/my-products/:id",
  requireSeller,
  async (req, res) => {
    let connection;

    try {
      const productId = Number(req.params.id);

      if (!Number.isInteger(productId) || productId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid product ID."
        });
      }

      connection = await pool.getConnection();
      await connection.beginTransaction();

      const [products] = await connection.query(
        `SELECT product_id
         FROM products
         WHERE product_id = ? AND seller_id = ?`,
        [productId, req.session.seller.id]
      );

      if (!products.length) {
        await connection.rollback();

        return res.status(404).json({
          success: false,
          message: "Product not found."
        });
      }

      const [images] = await connection.query(
        "SELECT image_path FROM product_images WHERE product_id = ?",
        [productId]
      );

      await connection.query(
        "DELETE FROM products WHERE product_id = ? AND seller_id = ?",
        [productId, req.session.seller.id]
      );

      await connection.commit();

      removeOldImages(images);

      res.json({
        success: true,
        message: "Product deleted successfully."
      });

    } catch (error) {
      if (connection) await connection.rollback();

      console.error(error);

      res.status(500).json({
        success: false,
        message: "Unable to delete product."
      });

    } finally {
      if (connection) connection.release();
    }
  }
);

// BUYER ENQUIRY

app.post("/api/enquiries", async (req, res) => {
  let connection;

  try {
    const productId = Number(req.body.product_id);
    const buyerName = cleanText(req.body.buyer_name, 100);
    const buyerPhone = cleanText(req.body.buyer_phone, 20);
    const message = cleanText(req.body.message, 1000);

    if (
      !productId ||
      !buyerName ||
      !/^[0-9+\-\s]{7,20}$/.test(buyerPhone)
    ) {
      return res.status(400).json({
        success: false,
        message: "Enter your name and a valid phone number."
      });
    }

    const [product] = await pool.query(
      `SELECT product_id
       FROM products
       WHERE product_id = ?
       AND approval_status = 'Approved'`,
      [productId]
    );

    if (!product.length) {
      return res.status(404).json({
        success: false,
        message: "Product is unavailable."
      });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [buyerResult] = await connection.query(
      "INSERT INTO buyers (buyer_name, phone) VALUES (?, ?)",
      [buyerName, buyerPhone]
    );

    await connection.query(
      `INSERT INTO enquiries
        (buyer_id, product_id, message)
       VALUES (?, ?, ?)`,
      [buyerResult.insertId, productId, message]
    );

    await connection.commit();

    res.json({
      success: true,
      message: "Enquiry sent to TRICHY DEALSS admin. Our team will contact you."
    });

  } catch (error) {
    if (connection) await connection.rollback();

    console.error("ENQUIRY ERROR:", error);

    res.status(500).json({
      success: false,
      message: "Could not send enquiry."
    });

  } finally {
    if (connection) connection.release();
  }
});

// ADMIN LOGIN

app.post("/api/admin/login", (req, res) => {
  const email = cleanText(req.body.email, 150).toLowerCase();
  const password = String(req.body.password || "");

  if (
    !process.env.ADMIN_EMAIL ||
    !process.env.ADMIN_PASSWORD ||
    email !== process.env.ADMIN_EMAIL.toLowerCase() ||
    password !== process.env.ADMIN_PASSWORD
  ) {
    return res.status(401).json({
      success: false,
      message: "Admin credentials are incorrect."
    });
  }

  req.session.admin = { email };

  res.json({
    success: true,
    message: "Admin login successful."
  });
});

// ADMIN SUMMARY

app.get("/api/admin/summary", requireAdmin, async (_req, res) => {
  try {
    const [[products]] = await pool.query(
      "SELECT COUNT(*) AS total FROM products"
    );

    const [[pending]] = await pool.query(
      "SELECT COUNT(*) AS total FROM products WHERE approval_status='Pending'"
    );

    const [[approved]] = await pool.query(
      "SELECT COUNT(*) AS total FROM products WHERE approval_status='Approved'"
    );

    const [[enquiries]] = await pool.query(
      "SELECT COUNT(*) AS total FROM enquiries WHERE enquiry_status='New'"
    );

    res.json({
      success: true,
      total: products.total,
      pending: pending.total,
      approved: approved.total,
      newEnquiries: enquiries.total
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Unable to load admin summary."
    });
  }
});

// ADMIN PRODUCT LIST

app.get("/api/admin/products", requireAdmin, async (req, res) => {
  try {
    const status = ["Pending", "Approved", "Rejected"].includes(req.query.status)
      ? req.query.status
      : "Pending";

    const [rows] = await pool.query(
      `SELECT
        p.*,
        s.seller_name,
        s.email,
        (
          SELECT GROUP_CONCAT(pi.image_path SEPARATOR ',')
          FROM product_images pi
          WHERE pi.product_id = p.product_id
        ) AS images
       FROM products p
       JOIN sellers s ON s.seller_id = p.seller_id
       WHERE p.approval_status = ?
       ORDER BY p.created_at DESC`,
      [status]
    );

    res.json({
      success: true,
      products: rows
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Unable to load admin products."
    });
  }
});

// ADMIN APPROVE / REJECT PRODUCTS

app.patch("/api/admin/products/:id", requireAdmin, async (req, res) => {
  try {
    const status = req.body.status;

    if (!["Approved", "Rejected", "Pending"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid status."
      });
    }

    const [result] = await pool.query(
      "UPDATE products SET approval_status = ? WHERE product_id = ?",
      [status, Number(req.params.id)]
    );

    if (!result.affectedRows) {
      return res.status(404).json({
        success: false,
        message: "Product not found."
      });
    }

    res.json({
      success: true,
      message: `Product ${status.toLowerCase()}.`
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Unable to update product."
    });
  }
});

// ADMIN BUYER ENQUIRIES

app.get("/api/admin/enquiries", requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT
        e.*,
        b.buyer_name,
        b.phone AS buyer_phone,
        p.product_name,
        p.product_code
       FROM enquiries e
       JOIN buyers b ON b.buyer_id = e.buyer_id
       JOIN products p ON p.product_id = e.product_id
       ORDER BY e.created_at DESC`
    );

    res.json({
      success: true,
      enquiries: rows
    });

  } catch (error) {
    console.error("ADMIN ENQUIRY ERROR:", error);

    res.status(500).json({
      success: false,
      message: "Unable to load enquiries."
    });
  }
});

// ADMIN UPDATE ENQUIRY STATUS

app.patch("/api/admin/enquiries/:id", requireAdmin, async (req, res) => {
  try {
    const status = req.body.status;

    const allowedStatuses = [
      "New",
      "Contacted",
      "Negotiating",
      "Confirmed",
      "Completed",
      "Cancelled",
      "Disputed"
    ];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid status."
      });
    }

    await pool.query(
      "UPDATE enquiries SET enquiry_status = ? WHERE enquiry_id = ?",
      [status, Number(req.params.id)]
    );

    res.json({
      success: true,
      message: "Enquiry updated."
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Unable to update enquiry."
    });
  }
});

// ADMIN IMAGE VIEW

app.get("/api/admin/image/:filename", requireAdmin, (req, res) => {
  const filename = path.basename(req.params.filename);
  const fullPath = path.join(uploadDir, filename);

  if (!fs.existsSync(fullPath)) {
    return res.sendStatus(404);
  }

  res.sendFile(fullPath);
});

// ERROR HANDLER

app.use((err, _req, res, _next) => {
  console.error(err.message);

  const message = err instanceof multer.MulterError
    ? (
        err.code === "LIMIT_FILE_SIZE"
          ? "Each image must be 5 MB or less."
          : "Maximum 3 images are allowed."
      )
    : err.message || "Something went wrong.";

  res.status(400).json({
    success: false,
    message
  });
});

// START SERVER

(async () => {
  try {
    await testConnection();

    app.listen(PORT, () => {
      console.log(`TRICHY DEALSS running at http://localhost:${PORT}`);
    });

  } catch (error) {
    console.error("Could not start TRICHY DEALSS:", error.message);
    process.exit(1);
  }
})();
