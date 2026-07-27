require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

const dbConfig = {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: { rejectUnauthorized: false },
    multipleStatements: true
};

function buildSchemaSql(adminPasswordHash, commuterPasswordHash) {
    return `
CREATE TABLE IF NOT EXISTS users (
    user_id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(100) NOT NULL UNIQUE,
    password VARCHAR(255) NOT NULL,
    role ENUM('Commuter', 'Admin') DEFAULT 'Commuter',
    trust_score INT DEFAULT 10,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS incidents (
    incident_id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    type VARCHAR(50) NOT NULL,
    latitude DECIMAL(10, 6) NOT NULL,
    longitude DECIMAL(10, 6) NOT NULL,
    description TEXT,
    status ENUM('Pending Verification', 'Approved', 'Rejected', 'Expired') DEFAULT 'Pending Verification',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS upvotes (
    upvote_id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    incident_id INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, incident_id),
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (incident_id) REFERENCES incidents(incident_id) ON DELETE CASCADE
);

-- Insert/Update Default Admin Credentials accurately
INSERT INTO users (user_id, name, email, password, role, trust_score) 
VALUES (1, ${mysql.escape(process.env.ADMIN_NAME)}, ${mysql.escape(process.env.ADMIN_EMAIL)}, ${mysql.escape(adminPasswordHash)}, 'Admin', 100)
ON DUPLICATE KEY UPDATE 
    name=${mysql.escape(process.env.ADMIN_NAME)}, 
    email=${mysql.escape(process.env.ADMIN_EMAIL)}, 
    password=${mysql.escape(adminPasswordHash)}, 
    role='Admin';

INSERT INTO users (user_id, name, email, password, role, trust_score) 
VALUES (2, 'John Doe', 'john@gmail.com', ${mysql.escape(commuterPasswordHash)}, 'Commuter', 15)
ON DUPLICATE KEY UPDATE 
    name='John Doe',
    email='john@gmail.com',
    password=${mysql.escape(commuterPasswordHash)},
    role='Commuter';
`;
}

async function initializeDatabase() {
    try {
        console.log('⏳ Connecting to Aiven defaultdb...');
        const connection = await mysql.createConnection(dbConfig);
        const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
        const adminPasswordHash = await bcrypt.hash(adminPassword, 10);
        const commuterPasswordHash = await bcrypt.hash('user123', 10);
        const schemaSql = buildSchemaSql(adminPasswordHash, commuterPasswordHash);
        console.log('✅ Connected!');

        console.log('⏳ Syncing tables and admin credentials...');
        await connection.query(schemaSql);
        console.log('🎉 Database setup complete! Admin credentials synced.');

        await connection.end();
    } catch (error) {
        console.error('❌ Error initializing database:', error.message);
    }
}

initializeDatabase();

