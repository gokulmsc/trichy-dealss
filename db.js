require("dotenv").config();
const mysql = require("mysql2/promise");

const pool = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "trichy_deals",
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  charset: "utf8mb4"
});

async function testConnection() {
  const connection = await pool.getConnection();
  try {
    await connection.query("SELECT 1");
    console.log("MySQL Connected Successfully!");
  } finally {
    connection.release();
  }
}

module.exports = { pool, testConnection };
