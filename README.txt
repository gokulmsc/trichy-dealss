TRICHY DEALSS - FULL PROJECT

Included: Node.js + Express backend, MySQL schema, seller registration/login, product upload (up to 3 images), admin approval/rejection, public approved listings, buyer enquiries routed to admin, seller product list, admin enquiry management.

PRIVACY: Seller phone/WhatsApp/contact details are not shown publicly. Buyers submit enquiries to TRICHY DEALSS admin, who coordinates with the seller. Do not put phone numbers in listing text or photos.

SETUP (Windows)
1. Keep a backup of your existing project folder and uploads.
2. Copy .env.example to .env and enter your own MySQL password. Change ADMIN_PASSWORD and SESSION_SECRET.
3. If your database trichy_deals and tables already exist, DO NOT drop them. The included SQL uses CREATE TABLE IF NOT EXISTS; review schema differences before applying.
4. In this folder run: npm install
5. Run: npm start
6. Open http://localhost:3000

ADMIN: http://localhost:3000/admin.html. Credentials are ADMIN_EMAIL and ADMIN_PASSWORD from .env.
SELLER: /register.html and /login.html.

This ZIP does not include node_modules, private .env credentials, or your existing uploaded images. Copy existing uploads into uploads/ if migrating.
