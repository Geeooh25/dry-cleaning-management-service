const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cors = require('cors');
require('dotenv').config();

const app = express();
const PORT = 3000;
const SECRET_KEY = '-secret-key-change-this';

// ==================== MIDDLEWARE ====================
app.use(cors());
app.use(express.json());

// Serve static files from public folder (for all other HTML, CSS, JS files)
app.use(express.static('public'));

// ==================== ROOT ROUTE ====================
// Serve index.html from root folder
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Helper function to capitalize name
function capitalizeName(name) {
    if (!name) return '';
    return name.split(' ').map(word => {
        if (word.length === 0) return '';
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    }).join(' ');
}

// Database setup
const db = new sqlite3.Database('./database.sqlite', (err) => {
    if (err) {
        console.error('Database connection error:', err);
    } else {
        console.log('Connected to SQLite database');
        initializeDatabase();
    }
});

// Initialize database tables
function initializeDatabase() {
    // Customers table
    db.run(`CREATE TABLE IF NOT EXISTS customers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name VARCHAR(100) NOT NULL,
        phone VARCHAR(20) NOT NULL,
        email VARCHAR(100),
        address TEXT,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Services table
    db.run(`CREATE TABLE IF NOT EXISTS services (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name VARCHAR(100) NOT NULL,
        category VARCHAR(50) DEFAULT 'clothing',
        price DECIMAL(10,2) NOT NULL,
        is_active BOOLEAN DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Orders table
    db.run(`CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_number VARCHAR(20) UNIQUE NOT NULL,
        customer_id INTEGER NOT NULL,
        order_date DATETIME DEFAULT CURRENT_TIMESTAMP,
        expected_pickup_date DATE,
        status VARCHAR(20) DEFAULT 'pending',
        subtotal DECIMAL(10,2),
        total DECIMAL(10,2),
        payment_status VARCHAR(20) DEFAULT 'unpaid',
        notes TEXT,
        FOREIGN KEY (customer_id) REFERENCES customers(id)
    )`);

    // Order items table
    db.run(`CREATE TABLE IF NOT EXISTS order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL,
        service_id INTEGER NOT NULL,
        quantity INTEGER DEFAULT 1,
        unit_price DECIMAL(10,2) NOT NULL,
        subtotal DECIMAL(10,2),
        special_instructions TEXT,
        FOREIGN KEY (order_id) REFERENCES orders(id),
        FOREIGN KEY (service_id) REFERENCES services(id)
    )`);

    // Order timeline table
    db.run(`CREATE TABLE IF NOT EXISTS order_timeline (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL,
        status VARCHAR(20) NOT NULL,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (order_id) REFERENCES orders(id)
    )`);

    // Admin users table
    db.run(`CREATE TABLE IF NOT EXISTS admin_users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username VARCHAR(50) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Insert default services if none exist
    db.get("SELECT COUNT(*) as count FROM services", (err, row) => {
        if (err) return;
        if (row.count === 0) {
            const defaultServices = [
                ['Men\'s Shirt', 'clothing', 3.00],
                ['Men\'s Pants', 'clothing', 4.50],
                ['Suit Jacket', 'clothing', 7.00],
                ['Women\'s Blouse', 'clothing', 4.00],
                ['Women\'s Dress', 'clothing', 8.00],
                ['Skirt', 'clothing', 4.50],
                ['Tie', 'clothing', 2.00],
                ['Sweater', 'clothing', 5.00],
                ['Curtains (per panel)', 'household', 12.00],
                ['Comforter', 'household', 15.00],
                ['Blanket', 'household', 10.00],
                ['Tuxedo Rental', 'renting', 89.00],
                ['Formal Dress Rental', 'renting', 79.00],
                ['Suit Rental', 'renting', 69.00],
                ['Hemming Pants', 'alterations', 12.00],
                ['Sleeve Adjustment', 'alterations', 15.00],
                ['Dress Alteration', 'alterations', 25.00],
                ['Zipper Replacement', 'alterations', 18.00]
            ];
            
            const insert = db.prepare("INSERT INTO services (name, category, price) VALUES (?, ?, ?)");
            defaultServices.forEach(service => {
                insert.run(service);
            });
            insert.finalize();
            console.log('Default services added');
        }
    });

    // Insert default admin if none exist
    db.get("SELECT COUNT(*) as count FROM admin_users", (err, row) => {
        if (err) return;
        if (row.count === 0) {
            bcrypt.hash('admin123', 10, (err, hash) => {
                if (!err) {
                    db.run("INSERT INTO admin_users (username, password_hash) VALUES (?, ?)", 
                        ['admin', hash]);
                    console.log('Default admin created (username: admin, password: admin123)');
                }
            });
        }
    });
}

// Helper function to generate order number
function generateOrderNumber(callback) {
    const today = new Date();
    const dateStr = today.toISOString().slice(0, 10).replace(/-/g, '');
    
    db.get("SELECT order_number FROM orders WHERE order_number LIKE ? ORDER BY order_number DESC LIMIT 1",
        [`DC-${dateStr}-%`], (err, row) => {
            if (err) {
                callback(err);
                return;
            }
            
            let sequence = 1;
            if (row) {
                const lastSeq = parseInt(row.order_number.split('-')[2]);
                sequence = lastSeq + 1;
            }
            
            const orderNumber = `DC-${dateStr}-${String(sequence).padStart(3, '0')}`;
            callback(null, orderNumber);
        });
}

// Middleware to verify JWT
function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
        return res.status(401).json({ error: 'Access denied' });
    }
    
    jwt.verify(token, SECRET_KEY, (err, user) => {
        if (err) {
            return res.status(403).json({ error: 'Invalid token' });
        }
        req.user = user;
        next();
    });
}

// ==================== AUTH ENDPOINTS ====================
app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body;
    
    db.get("SELECT * FROM admin_users WHERE username = ?", [username], (err, user) => {
        if (err || !user) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }
        
        bcrypt.compare(password, user.password_hash, (err, result) => {
            if (err || !result) {
                return res.status(401).json({ error: 'Invalid credentials' });
            }
            
            const token = jwt.sign({ id: user.id, username: user.username }, SECRET_KEY, { expiresIn: '24h' });
            res.json({ token, username: user.username });
        });
    });
});

// ==================== CUSTOMER ENDPOINTS ====================
app.get('/api/customers', authenticateToken, (req, res) => {
    const { q } = req.query;
    let query = "SELECT * FROM customers ORDER BY created_at DESC";
    let params = [];
    
    if (q) {
        query = "SELECT * FROM customers WHERE name LIKE ? OR phone LIKE ? ORDER BY created_at DESC";
        params = [`%${q}%`, `%${q}%`];
    }
    
    db.all(query, params, (err, rows) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        res.json(rows);
    });
});

app.get('/api/customers/:id', authenticateToken, (req, res) => {
    db.get("SELECT * FROM customers WHERE id = ?", [req.params.id], (err, row) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        if (!row) {
            res.status(404).json({ error: 'Customer not found' });
            return;
        }
        res.json(row);
    });
});

app.post('/api/customers', authenticateToken, (req, res) => {
    let { name, phone, email, address, notes } = req.body;
    
    name = capitalizeName(name);
    
    db.run("INSERT INTO customers (name, phone, email, address, notes) VALUES (?, ?, ?, ?, ?)",
        [name, phone, email, address, notes], function(err) {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            res.json({ id: this.lastID, name, phone });
        });
});

app.put('/api/customers/:id', authenticateToken, (req, res) => {
    let { name, phone, email, address, notes } = req.body;
    
    name = capitalizeName(name);
    
    db.run("UPDATE customers SET name = ?, phone = ?, email = ?, address = ?, notes = ? WHERE id = ?",
        [name, phone, email, address, notes, req.params.id], function(err) {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            res.json({ updated: this.changes });
        });
});

// ==================== SERVICE ENDPOINTS ====================
app.get('/api/services', authenticateToken, (req, res) => {
    const { category, active } = req.query;
    let query = "SELECT * FROM services WHERE 1=1";
    let params = [];
    
    if (active === 'true') {
        query += " AND is_active = 1";
    }
    if (category) {
        query += " AND category = ?";
        params.push(category);
    }
    query += " ORDER BY category, name";
    
    db.all(query, params, (err, rows) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        res.json(rows);
    });
});

app.post('/api/services', authenticateToken, (req, res) => {
    const { name, category, price } = req.body;
    
    db.run("INSERT INTO services (name, category, price) VALUES (?, ?, ?)",
        [name, category, price], function(err) {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            res.json({ id: this.lastID, name, category, price });
        });
});

app.put('/api/services/:id', authenticateToken, (req, res) => {
    const { name, category, price, is_active } = req.body;
    
    db.run("UPDATE services SET name = ?, category = ?, price = ?, is_active = ? WHERE id = ?",
        [name, category, price, is_active, req.params.id], function(err) {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            res.json({ updated: this.changes });
        });
});

// ==================== ORDER ENDPOINTS ====================
app.get('/api/orders', authenticateToken, (req, res) => {
    const { status, date, customer_id } = req.query;
    let query = `
        SELECT o.*, c.name as customer_name, c.phone as customer_phone
        FROM orders o
        JOIN customers c ON o.customer_id = c.id
        WHERE 1=1
    `;
    let params = [];
    
    if (status) {
        query += " AND o.status = ?";
        params.push(status);
    }
    if (customer_id) {
        query += " AND o.customer_id = ?";
        params.push(customer_id);
    }
    if (date) {
        query += " AND DATE(o.order_date) = ?";
        params.push(date);
    }
    
    query += " ORDER BY o.order_date DESC";
    
    db.all(query, params, (err, rows) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        res.json(rows);
    });
});

app.get('/api/orders/:id', authenticateToken, (req, res) => {
    const orderId = req.params.id;
    
    db.get(`
        SELECT o.*, c.name as customer_name, c.phone as customer_phone, c.address, c.email
        FROM orders o
        JOIN customers c ON o.customer_id = c.id
        WHERE o.id = ?
    `, [orderId], (err, order) => {
        if (err || !order) {
            res.status(500).json({ error: err?.message || 'Order not found' });
            return;
        }
        
        db.all(`
            SELECT oi.*, s.name as service_name, s.category
            FROM order_items oi
            JOIN services s ON oi.service_id = s.id
            WHERE oi.order_id = ?
        `, [orderId], (err, items) => {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            
            db.all(`
                SELECT * FROM order_timeline
                WHERE order_id = ?
                ORDER BY created_at DESC
            `, [orderId], (err, timeline) => {
                res.json({ ...order, items, timeline });
            });
        });
    });
});

app.post('/api/orders', authenticateToken, (req, res) => {
    const { customer_id, items, expected_pickup_date, notes } = req.body;
    
    if (!items || items.length === 0) {
        return res.status(400).json({ error: 'At least one item is required' });
    }
    
    generateOrderNumber((err, orderNumber) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        
        let subtotal = 0;
        const orderItems = items.map(item => {
            const itemSubtotal = item.unit_price * item.quantity;
            subtotal += itemSubtotal;
            return { ...item, subtotal: itemSubtotal };
        });
        
        const total = subtotal;
        
        db.run(`
            INSERT INTO orders (order_number, customer_id, expected_pickup_date, subtotal, total, notes)
            VALUES (?, ?, ?, ?, ?, ?)
        `, [orderNumber, customer_id, expected_pickup_date, subtotal, total, notes], function(err) {
            if (err) {
                res.status(500).json({ error: err.message });
                return;
            }
            
            const orderId = this.lastID;
            
            const insertItem = db.prepare(`
                INSERT INTO order_items (order_id, service_id, quantity, unit_price, subtotal, special_instructions)
                VALUES (?, ?, ?, ?, ?, ?)
            `);
            
            orderItems.forEach(item => {
                insertItem.run(orderId, item.service_id, item.quantity, item.unit_price, item.subtotal, item.special_instructions);
            });
            
            insertItem.finalize();
            
            db.run(`
                INSERT INTO order_timeline (order_id, status, notes)
                VALUES (?, ?, ?)
            `, [orderId, 'pending', 'Order created']);
            
            res.json({ id: orderId, order_number: orderNumber });
        });
    });
});

app.put('/api/orders/:id/status', authenticateToken, (req, res) => {
    const { status, notes } = req.body;
    
    db.run("UPDATE orders SET status = ? WHERE id = ?", [status, req.params.id], function(err) {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        
        db.run(`
            INSERT INTO order_timeline (order_id, status, notes)
            VALUES (?, ?, ?)
        `, [req.params.id, status, notes || `Status changed to ${status}`]);
        
        res.json({ updated: this.changes });
    });
});

app.put('/api/orders/:id/payment', authenticateToken, (req, res) => {
    const { payment_status } = req.body;
    
    db.run("UPDATE orders SET payment_status = ? WHERE id = ?", [payment_status, req.params.id], function(err) {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        res.json({ updated: this.changes });
    });
});

// ==================== REPORT ENDPOINTS ====================
app.get('/api/reports/daily', authenticateToken, (req, res) => {
    const { date } = req.query;
    const reportDate = date || new Date().toISOString().slice(0, 10);
    
    db.get(`
        SELECT 
            COUNT(*) as order_count,
            COALESCE(SUM(total), 0) as total_revenue,
            COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN total ELSE 0 END), 0) as paid_revenue,
            COALESCE(SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END), 0) as ready_count
        FROM orders
        WHERE DATE(order_date) = ?
    `, [reportDate], (err, summary) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        
        db.all(`
            SELECT o.order_number, c.name, o.total, o.status, o.payment_status
            FROM orders o
            JOIN customers c ON o.customer_id = c.id
            WHERE DATE(o.order_date) = ?
            ORDER BY o.order_date DESC
        `, [reportDate], (err, orders) => {
            res.json({ date: reportDate, summary, orders });
        });
    });
});

// ==================== RECEIPT ENDPOINT ====================
app.get('/api/orders/:id/receipt', authenticateToken, (req, res) => {
    const orderId = req.params.id;
    
    db.get(`
        SELECT o.*, c.name as customer_name, c.phone as customer_phone, c.address
        FROM orders o
        JOIN customers c ON o.customer_id = c.id
        WHERE o.id = ?
    `, [orderId], (err, order) => {
        if (err || !order) {
            res.status(500).json({ error: err?.message || 'Order not found' });
            return;
        }
        
        db.all(`
            SELECT oi.*, s.name as service_name
            FROM order_items oi
            JOIN services s ON oi.service_id = s.id
            WHERE oi.order_id = ?
        `, [orderId], (err, items) => {
            res.json({ order, items });
        });
    });
});

// ==================== EXPORT CUSTOMER DATA ====================
app.get('/api/customers/:id/export', authenticateToken, (req, res) => {
    const customerId = req.params.id;
    
    db.get("SELECT * FROM customers WHERE id = ?", [customerId], (err, customer) => {
        if (err || !customer) {
            return res.status(404).json({ error: 'Customer not found' });
        }
        
        db.all(`
            SELECT 
                o.order_number,
                o.order_date,
                o.status,
                o.total,
                o.payment_status,
                o.expected_pickup_date,
                o.notes as order_notes,
                GROUP_CONCAT(
                    oi.quantity || 'x ' || s.name || 
                    CASE WHEN oi.special_instructions IS NOT NULL AND oi.special_instructions != '' 
                         THEN ' (' || oi.special_instructions || ')' 
                         ELSE '' 
                    END, 
                    '; '
                ) as items
            FROM orders o
            LEFT JOIN order_items oi ON o.id = oi.order_id
            LEFT JOIN services s ON oi.service_id = s.id
            WHERE o.customer_id = ?
            GROUP BY o.id
            ORDER BY o.order_date DESC
        `, [customerId], (err, orders) => {
            if (err) {
                return res.status(500).json({ error: err.message });
            }
            
            let csv = 'Order Number,Date,Status,Total Amount,Payment Status,Expected Pickup,Items,Order Notes\n';
            
            orders.forEach(order => {
                const itemsEscaped = order.items ? `"${order.items.replace(/"/g, '""')}"` : '';
                const notesEscaped = order.order_notes ? `"${order.order_notes.replace(/"/g, '""')}"` : '';
                
                const row = [
                    order.order_number,
                    order.order_date,
                    order.status,
                    order.total,
                    order.payment_status,
                    order.expected_pickup_date || '',
                    itemsEscaped,
                    notesEscaped
                ];
                csv += row.join(',') + '\n';
            });
            
            const totalSpent = orders.reduce((sum, order) => sum + order.total, 0);
            const summary = `\n\nCUSTOMER SUMMARY\n"Customer Name","${customer.name}"\n"Phone","${customer.phone}"\n"Email","${customer.email || ''}"\n"Address","${customer.address || ''}"\n"Total Orders",${orders.length}\n"Total Spent",$${totalSpent.toFixed(2)}\n"Export Date","${new Date().toLocaleString()}"\n`;
            
            csv += summary;
            
            res.json({
                csv: csv,
                customer_name: customer.name,
                total_orders: orders.length,
                total_spent: totalSpent
            });
        });
    });
});

// ==================== START SERVER ====================
app.listen(PORT, () => {
    console.log(`\n✅ Server running on http://localhost:${PORT}`);
    console.log(`📄 Landing page: http://localhost:${PORT}/`);
    console.log(`🔐 Login page: http://localhost:${PORT}/login.html`);
    console.log(`📊 Dashboard: http://localhost:${PORT}/dashboard.html`);
    console.log(`👥 Customers: http://localhost:${PORT}/customers.html`);
    console.log(`🛠️ Services: http://localhost:${PORT}/services.html`);
    console.log(`📦 Orders: http://localhost:${PORT}/orders.html`);
});