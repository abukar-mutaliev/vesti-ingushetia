const bcrypt = require('bcrypt');
const { Sequelize, DataTypes } = require('sequelize');
require('dotenv').config();

const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;
const adminUsername = process.env.ADMIN_USERNAME || 'admin';

if (!process.env.DB_NAME || !process.env.DB_USER || !process.env.DB_PASSWORD) {
    console.error('Задайте DB_NAME, DB_USER и DB_PASSWORD в окружении.');
    process.exit(1);
}

if (!adminEmail || !adminPassword || adminPassword.length < 12) {
    console.error('Задайте ADMIN_EMAIL и ADMIN_PASSWORD. Пароль должен быть не короче 12 символов.');
    process.exit(1);
}

const sequelize = new Sequelize({
    dialect: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 5432,
    database: process.env.DB_NAME,
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    logging: false,
});

const User = sequelize.define('User', {
    username: { type: DataTypes.STRING, allowNull: false },
    email: { type: DataTypes.STRING, allowNull: false, unique: true },
    password: { type: DataTypes.STRING, allowNull: false },
    isAdmin: { type: DataTypes.BOOLEAN, defaultValue: false },
}, {
    tableName: 'users',
    timestamps: true,
});

async function createAdmin() {
    try {
        await sequelize.authenticate();
        await User.sync();

        const existingAdmin = await User.findOne({ where: { email: adminEmail } });
        if (existingAdmin) {
            if (!existingAdmin.isAdmin) {
                await existingAdmin.update({ isAdmin: true });
            }
            console.log(`Администратор уже есть: ${existingAdmin.email}`);
            return;
        }

        const hashedPassword = await bcrypt.hash(adminPassword, 12);
        const admin = await User.create({
            username: adminUsername,
            email: adminEmail,
            password: hashedPassword,
            isAdmin: true,
        });

        console.log(`Администратор создан: ${admin.email}`);
    } catch (error) {
        console.error('Не удалось создать администратора:', error.message);
        process.exitCode = 1;
    } finally {
        await sequelize.close();
    }
}

createAdmin();
