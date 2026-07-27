const path = require('path');
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const db = require('./config/db');

const app = express();

// Middleware
// ২. Static Files Serve করার জন্য এই লাইনটি যোগ করো (app.use(express.json()) এর নিচে)
app.use(express.static('public'));

// ৩. রুট রিডাইরেকশন (ঐচ্ছিক, যাতে ব্রাউজারে localhost:5000 ঢুকলে সরাসরি index.html পায়)
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.use(cors());
app.use(express.json());

// ==========================================================================
// REST API ENDPOINTS
// ==========================================================================

async function expireOldIncidents() {
    try {
        const [result] = await db.query(`
            UPDATE incidents
            SET status = 'Expired'
            WHERE status IN ('Pending Verification', 'Approved')
              AND created_at < DATE_SUB(NOW(), INTERVAL 4 HOUR)
        `);

        if (result.affectedRows > 0) {
            console.log(`Expired ${result.affectedRows} old incident(s).`);
        }
    } catch (err) {
        console.error('Error expiring old incidents:', err);
    }
}

// 1. GET ALL INCIDENTS (Fetch list with Upvote count)
app.get('/api/incidents', async (req, res) => {
    try {
        const includeExpired = req.query.includeExpired === 'true';
        const statusFilter = includeExpired ? '' : "WHERE i.status <> 'Expired'";

        const [rows] = await db.query(`
            SELECT i.*, COUNT(u.upvote_id) AS upvotes_count 
            FROM incidents i 
            LEFT JOIN upvotes u ON i.incident_id = u.incident_id 
            ${statusFilter}
            GROUP BY i.incident_id 
            ORDER BY i.created_at DESC
        `);
        res.json(rows);
    } catch (err) {
        console.error('Error fetching incidents:', err);
        res.status(500).json({ error: 'Failed to fetch incidents' });
    }
});

// 2. GET USER DETAILS (Fetch Trust Score)
app.get('/api/users/:id', async (req, res) => {
    try {
        const [rows] = await db.query('SELECT user_id, name, trust_score, role FROM users WHERE user_id = ?', [req.params.id]);
        if (rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }
        res.json(rows[0]);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch user' });
    }
});

// 3. POST NEW INCIDENT (Save report to DB)
app.post('/api/incidents', async (req, res) => {
    const { user_id, type, latitude, longitude, description } = req.body;

    if (!type || !latitude || !longitude) {
        return res.status(400).json({ error: 'Missing required fields' });
    }

    try {
        const defaultUserId = user_id || 2; 

        const [result] = await db.query(
            `INSERT INTO incidents (user_id, type, latitude, longitude, description, status) 
             VALUES (?, ?, ?, ?, ?, 'Pending Verification')`,
            [defaultUserId, type, latitude, longitude, description || '']
        );

        res.status(201).json({
            message: 'Incident reported successfully!',
            incidentId: result.insertId
        });
    } catch (err) {
        console.error('Error inserting incident:', err);
        res.status(500).json({ error: 'Failed to save incident' });
    }
});

// 4. ADMIN: UPDATE INCIDENT STATUS & ADJUST TRUST SCORE
app.put('/api/incidents/:id/status', async (req, res) => {
    const { status } = req.body;
    const incidentId = req.params.id;

    if (!['Approved', 'Rejected'].includes(status)) {
        return res.status(400).json({ error: 'Invalid status value' });
    }

    try {
        const [incidents] = await db.query('SELECT user_id FROM incidents WHERE incident_id = ?', [incidentId]);
        if (incidents.length === 0) return res.status(404).json({ error: 'Incident not found' });
        
        const reporterId = incidents[0].user_id;

        await db.query('UPDATE incidents SET status = ? WHERE incident_id = ?', [status, incidentId]);

        if (status === 'Approved') {
            await db.query('UPDATE users SET trust_score = trust_score + 5 WHERE user_id = ?', [reporterId]);
        } else if (status === 'Rejected') {
            await db.query('UPDATE users SET trust_score = GREATEST(0, trust_score - 2) WHERE user_id = ?', [reporterId]);
        }

        res.json({ message: `Incident successfully marked as ${status}!` });
    } catch (err) {
        console.error('Error updating status:', err);
        res.status(500).json({ error: 'Failed to update incident status' });
    }
});

// 5. UPVOTE AN INCIDENT
app.post('/api/incidents/:id/upvote', async (req, res) => {
    const incidentId = req.params.id;
    const { user_id } = req.body;

    if (!user_id) {
        return res.status(400).json({ error: 'user_id is required' });
    }

    try {
        const [incidents] = await db.query(
            'SELECT incident_id, user_id, status FROM incidents WHERE incident_id = ?',
            [incidentId]
        );

        if (incidents.length === 0) {
            return res.status(404).json({ error: 'Incident not found' });
        }

        const [result] = await db.query(
            'INSERT IGNORE INTO upvotes (user_id, incident_id) VALUES (?, ?)',
            [user_id, incidentId]
        );

        if (result.affectedRows === 0) {
            return res.status(400).json({ message: 'You have already upvoted this incident!' });
        }

        const [[{ upvotes_count }]] = await db.query(
            'SELECT COUNT(*) AS upvotes_count FROM upvotes WHERE incident_id = ?',
            [incidentId]
        );

        let status = incidents[0].status;
        if (upvotes_count >= 3 && status === 'Pending Verification') {
            await db.query('UPDATE incidents SET status = ? WHERE incident_id = ?', ['Approved', incidentId]);
            await db.query('UPDATE users SET trust_score = trust_score + 5 WHERE user_id = ?', [incidents[0].user_id]);
            status = 'Approved';
        }

        res.json({
            message: 'Incident upvoted successfully!',
            upvotes_count,
            status
        });
    } catch (err) {
        console.error('Error upvoting incident:', err);
        res.status(500).json({ error: 'Failed to register upvote' });
    }
});

// ==========================================================================
// 6. USER REGISTER (SIGNUP)
// ==========================================================================
app.post('/api/register', async (req, res) => {
    const { name, email, password, role } = req.body;

    if (!name || !email || !password) {
        return res.status(400).json({ error: 'Please provide all required fields' });
    }

    try {
        const userRole = role || 'Commuter';
        const hashedPassword = await bcrypt.hash(password, 10);

        const [result] = await db.query(
            'INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)',
            [name, email, hashedPassword, userRole]
        );

        res.status(201).json({
            message: 'User registered successfully!',
            user: { user_id: result.insertId, name, email, role: userRole, trust_score: 10 }
        });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(400).json({ error: 'Email already exists!' });
        }
        console.error('Error registering user:', err);
        res.status(500).json({ error: 'Failed to register user' });
    }
});

// ==========================================================================
// 7. USER LOGIN
// ==========================================================================
app.post('/api/login', async (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ error: 'Please enter email and password' });
    }

    try {
        const [rows] = await db.query(
            'SELECT user_id, name, email, password, role, trust_score FROM users WHERE email = ?',
            [email]
        );

        if (rows.length === 0 || !(await bcrypt.compare(password, rows[0].password))) {
            return res.status(401).json({ error: 'Invalid email or password!' });
        }

        const { password: _password, ...user } = rows[0];

        res.json({
            message: 'Login successful!',
            user
        });
    } catch (err) {
        console.error('Error logging in:', err);
        res.status(500).json({ error: 'Login failed' });
    }
});

// ==========================================================================
// 8. PUBLIC EMERGENCY ALERTS APIs
// ==========================================================================

// Create new Public Alert (Admin only)
app.post('/api/alerts', async (req, res) => {
    const { admin_id, title, message } = req.body;

    if (!title || !message) {
        return res.status(400).json({ error: 'Title and Message are required' });
    }

    try {
        await db.query(
            'INSERT INTO public_alerts (admin_id, title, message) VALUES (?, ?, ?)',
            [admin_id || 1, title, message]
        );
        res.status(201).json({ message: 'Emergency alert published successfully!' });
    } catch (err) {
        console.error('Error posting alert:', err);
        res.status(500).json({ error: 'Failed to publish alert' });
    }
});

// Get Active Emergency Alerts for Commuters
app.get('/api/alerts/active', async (req, res) => {
    try {
        const [rows] = await db.query(
            'SELECT * FROM public_alerts ORDER BY created_at DESC LIMIT 1'
        );
        res.json(rows[0] || null);
    } catch (err) {
        console.error('Error fetching alerts:', err);
        res.status(500).json({ error: 'Failed to fetch active alerts' });
    }
});

// Start Server on Port 5000
const PORT = process.env.PORT || 5000;
expireOldIncidents();
setInterval(expireOldIncidents, 15 * 60 * 1000);
app.listen(PORT, () => {
    console.log(`🚀 RoadPulse Backend Server running on http://localhost:${PORT}`);
});

