require('dotenv').config();

process.env.TZ = 'Europe/Moscow';

const helmet = require('helmet');
const http = require('http');
const https = require('https');
const logger = require('./logger');
const express = require('express');
const cookieParser = require('cookie-parser');
const { sequelize } = require('./models/index');
const router = require('./routes/index');
const cors = require('cors');
const path = require('path');
const rateLimit = require('express-rate-limit');
const { authenticateAdmin } = require('./middlewares/auth.middleware');
const { isPathInside } = require('./utils/safePath');
require('./middlewares/cronJobs');
const botHandler = require('./middlewares/botHandler.middleware');
const fs = require('fs');
const { ensureElectionsSchema } = require('./utils/ensureElectionsSchema');
const { ensureNewsCategorySchema } = require('./utils/ensureNewsCategorySchema');

const useHttps = process.env.NODE_ENV !== 'production';
const credentials = useHttps
    ? {
        key: fs.readFileSync(path.join(__dirname, 'cf', 'private-key.pem'), 'utf8'),
        cert: fs.readFileSync(path.join(__dirname, 'cf', 'certificate.pem'), 'utf8'),
        ca: fs.readFileSync(path.join(__dirname, 'cf', 'csr.pem'), 'utf8'),
    }
    : null;

const uploadDir = process.env.UPLOAD_DIR || path.resolve(__dirname, '../uploads');

const allowedOrigins = process.env.CORS_ORIGIN.split(',');

const imagesDir = path.join(uploadDir, 'images');
const videoAdDir = path.join(uploadDir, 'videoAd');
const audioDir = path.join(uploadDir, 'audio');
const electionsDir = path.join(uploadDir, 'elections');
const avatarDir = path.join(uploadDir, 'avatars');
const publicDir = path.join(__dirname, '../public');


const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 5000;

const videoEmbedSources = [
    'https://www.youtube.com',
    'https://www.youtu.be',
    'https://www.youtube-nocookie.com',
    'https://img.youtube.com',
    'https://rutube.ru',
    'https://player.smotrim.ru',
    'https://embed.smotrim.ru',
    'https://vk.com',
    'https://vk.ru',
    'https://vkvideo.ru',
    'https://m.vk.com',
];

// Импорт утилиты для проверки IP-адресов роботов Яндекса
// Добавлены новые IP-адреса и подсети роботов Яндекса для вайтлиста
// Подробности: client/server/utils/yandexIPWhitelist.js
const { isYandexBotIP, getClientIP } = require('./utils/yandexIPWhitelist');

/**
 * Проверяет, является ли запрос запросом от бота
 * Проверяет как по User-Agent, так и по IP-адресу (для новых роботов Яндекса)
 */
const isBot = (req) => {
    const userAgent = req.headers['user-agent']?.toLowerCase() || '';
    const clientIP = getClientIP(req);
    
    // Проверяем по User-Agent
    const isBotByUA = userAgent.includes('bot') ||
        userAgent.includes('spider') ||
        userAgent.includes('crawler') ||
        userAgent.includes('yandex') ||
        userAgent.includes('googlebot');
    
    // Проверяем по IP-адресу (новые роботы Яндекса и адреса из уведомления Дзен/Новости)
    // Актуальный whitelist хранится в client/server/utils/yandexIPWhitelist.js
    const isYandexIP = isYandexBotIP(clientIP);
    
    return isBotByUA || isYandexIP;
};

app.use((req, res, next) => {
    // Логируем только важные запросы (API, новости, RSS) и боты
    const isApiRequest = req.url.startsWith('/api/');
    const isImportantRequest = req.url.startsWith('/news/') || req.url.startsWith('/rss');
    const clientIP = getClientIP(req);
    const isYandexBot = isYandexBotIP(clientIP);
    
    // Логируем только ботов и важные запросы (не статические файлы)
    if (isYandexBot && (isApiRequest || isImportantRequest)) {
        const moscowTime = new Date().toLocaleString('ru-RU', {
            timeZone: 'Europe/Moscow',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
        logger.info(`🤖 Yandex Bot: ${req.method} ${req.url} (IP: ${clientIP})`);
    }
    // Остальные запросы не логируем (слишком много шума)
    next();
});

app.use((req, res, next) => {
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
});

const SENSITIVE_RESPONSE_KEYS = new Set([
    'password',
    'passwordHash',
    'resetToken',
    'refreshToken',
]);

const stripSensitiveFields = (value, seen = new WeakSet()) => {
    if (!value || typeof value !== 'object') {
        return value;
    }
    if (seen.has(value) || Buffer.isBuffer(value) || value instanceof Date) {
        return value;
    }
    seen.add(value);

    if (typeof value.toJSON === 'function' && !Array.isArray(value)) {
        const plain = value.toJSON();
        if (plain !== value) {
            return stripSensitiveFields(plain, seen);
        }
    }

    if (Array.isArray(value)) {
        return value.map((item) => stripSensitiveFields(item, seen));
    }
    const output = {};
    for (const [key, nested] of Object.entries(value)) {
        if (SENSITIVE_RESPONSE_KEYS.has(key)) {
            continue;
        }
        output[key] = stripSensitiveFields(nested, seen);
    }
    return output;
};

app.use((req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = (body) => originalJson(stripSensitiveFields(body));
    next();
});

app.use(express.json({ limit: '5mb' }));
app.use(cookieParser());

const corsOptions = {
    origin: function (origin, callback) {
        const allowed = process.env.NODE_ENV === 'development'
            ? [
                'https://localhost:5173',
                'http://localhost:5173',
                'https://127.0.0.1:5173',
                'http://127.0.0.1:5173',
                ...allowedOrigins,
            ]
            : allowedOrigins;

        if (!origin || allowed.includes(origin)) {
            callback(null, true);
        } else {
            console.warn(`🚫 CORS заблокирован для: ${origin}`);
            callback(new Error('CORS policy violation'));
        }
    },
    methods: ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: [
        'Authorization',
        'Content-Type',
        'Accept',
        'Origin',
        'x-csrf-token',
    ],
    credentials: true,
    optionsSuccessStatus: 200,
};
app.use(cors(corsOptions));

app.use(
    helmet({
        crossOriginEmbedderPolicy: false,
        crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
        crossOriginResourcePolicy: { policy: 'cross-origin' },
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'", 'https://ingushetiatv.ru', 'https://yastatic.net', process.env.BASE_URL, ...videoEmbedSources],
                connectSrc: ["'self'", 'https://ingushetiatv.ru', 'https://yastatic.net', process.env.BASE_URL, ...videoEmbedSources],
                imgSrc: ["'self'", 'data:', 'blob:', 'https://ingushetiatv.ru', 'https://yastatic.net', process.env.BASE_URL, ...videoEmbedSources],
                mediaSrc: ["'self'", 'https://ingushetiatv.ru', 'https://yastatic.net', process.env.BASE_URL, ...videoEmbedSources],
                scriptSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    'https://ingushetiatv.ru',
                    'https://yastatic.net',
                    process.env.BASE_URL,
                    ...videoEmbedSources,
                ],
                styleSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    'https://ingushetiatv.ru',
                    'https://yastatic.net',
                    process.env.BASE_URL,
                    ...videoEmbedSources,
                ],
                fontSrc: ["'self'", 'https://ingushetiatv.ru', 'https://yastatic.net', 'data:', process.env.BASE_URL, ...videoEmbedSources],
                childSrc: ["'self'", 'blob:', process.env.BASE_URL, ...videoEmbedSources],
                frameSrc: ["'self'", 'blob:', process.env.BASE_URL, ...videoEmbedSources],
                frameAncestors: ["'self'"],
                objectSrc: ["'none'"],
            },
        },
        referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
        featurePolicy: {
            geolocation: ["'none'"],
        },
    }),
);

const limiter = rateLimit({
    windowMs: 10 * 60 * 1000, // Уменьшил до 10 минут
    max: process.env.NODE_ENV === 'development' ? 10000000 : 1500, // Увеличил до 1500 запросов за 10 минут
    message: 'Слишком много запросов с этого IP, попробуйте позже.',
    handler: (req, res, next) => {
        const moscowTime = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
        logger.warn(`🚫 [${moscowTime}] Rate limit exceeded for IP: ${req.ip} - URL: ${req.url}`);
        res.status(429).json({
            status: 'error',
            message: 'Слишком много запросов. Пожалуйста, попробуйте позже.',
            retryAfter: Math.ceil(limiter.windowMs / 1000),
        });
    },
    skip: (req) => {
        const requestPath = req.path;
        return isYandexBotIP(getClientIP(req)) ||
            requestPath.startsWith('/uploads/') ||
            requestPath.startsWith('/assets/') ||
            requestPath.startsWith('/api/rss') ||
            requestPath === '/rss' ||
            requestPath === '/robots.txt' ||
            requestPath === '/sitemap.xml' ||
            requestPath === '/favicon.ico';
    },
});
app.use(limiter);

app.use('/api/rss', require('./routes/rss'));
app.use('/rss', (req, res) => {
    res.redirect('/api/rss');
});

app.use(express.static(publicDir));

app.use((req, res, next) => {
    if (!req.path.startsWith('/uploads/')) {
        return next();
    }

    let relativePath;
    try {
        relativePath = decodeURIComponent(req.path.slice('/uploads/'.length));
    } catch (error) {
        return res.status(400).send('Недопустимый путь');
    }

    const candidate = path.resolve(uploadDir, relativePath);
    if (!isPathInside(uploadDir, candidate)) {
        return res.status(400).send('Недопустимый путь');
    }

    next();
});

// НАСТРОЙКА СТАТИЧЕСКИХ ФАЙЛОВ
app.use('/uploads/images', express.static(imagesDir, {
    setHeaders: (res, filePath, stat) => {
        res.setHeader('Cache-Control', 'public, max-age=86400'); // 24 часа
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    },
}));

app.use('/uploads/videoAd', express.static(videoAdDir, {
    setHeaders: (res, filePath, stat) => {
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('Access-Control-Allow-Origin', '*');
    },
}));

app.use('/uploads/audio', express.static(audioDir, {
    setHeaders: (res, filePath, stat) => {
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('Access-Control-Allow-Origin', '*');
    },
}));

app.use('/uploads/elections', express.static(electionsDir, {
    setHeaders: (res, filePath) => {
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('Access-Control-Allow-Origin', '*');

        if (filePath.toLowerCase().endsWith('.pdf')) {
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', 'inline');
        }
    },
}));

app.use('/uploads/avatars', express.static(avatarDir, {
    setHeaders: (res, filePath, stat) => {
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('Access-Control-Allow-Origin', '*');
    },
}));

// Папка temp для отложенных новостей (scheduled-* файлы)
const tempDir = path.join(__dirname, 'temp');
app.use('/uploads/temp', authenticateAdmin, express.static(tempDir, {
    dotfiles: 'deny',
    index: false,
    redirect: false,
    setHeaders: (res, filePath, stat) => {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Access-Control-Allow-Origin', '*');
    },
}));

app.use('/uploads', express.static(uploadDir, {
    setHeaders: (res, filePath, stat) => {
        console.log(`📂 [Static Uploads] Отдаем файл: ${filePath}`);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    },
}));

app.get('/robots.txt', (req, res) => {
    const domain = process.env.NODE_ENV === 'production' ? 'ingushetiatv.ru' : req.get('host');
    const robotsTxt = `User-agent: *
Allow: /
Disallow: /admin/
Disallow: /api/
Allow: /api/rss
Allow: /rss
Disallow: /login
Disallow: /register

User-agent: Yandex
Allow: /
Disallow: /admin/
Disallow: /api/
Allow: /api/rss
Allow: /rss
Disallow: /login
Disallow: /register
Clean-param: utm_source&utm_medium&utm_campaign&utm_term&utm_content
Host: ${domain}

Sitemap: https://${domain}/sitemap.xml
`;
    res.type('text/plain');
    res.send(robotsTxt);
});

app.get('/sitemap.xml', async (req, res) => {
    try {
        const News = require('./models').News;
        const Category = require('./models').Category;

        const news = await News.findAll({
            attributes: ['id', 'createdAt', 'updatedAt', 'publishDate']
        });

        const categories = await Category.findAll({
            attributes: ['id']
        });

        const domain = process.env.NODE_ENV === 'production' ? 'ingushetiatv.ru' : req.get('host');
        const protocol = process.env.NODE_ENV === 'production' ? 'https' : 'https';

        let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
        xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';

        xml += '  <url>\n';
        xml += `    <loc>${protocol}://${domain}/</loc>\n`;
        xml += '    <changefreq>daily</changefreq>\n';
        xml += '    <priority>1.0</priority>\n';
        xml += '  </url>\n';

        news.forEach(item => {
            const pubDate = item.publishDate || item.createdAt;
            const lastMod = item.updatedAt || pubDate;

            xml += '  <url>\n';
            xml += `    <loc>${protocol}://${domain}/news/${item.id}</loc>\n`;
            xml += `    <lastmod>${new Date(lastMod).toISOString().split('T')[0]}</lastmod>\n`;
            xml += '    <changefreq>monthly</changefreq>\n';
            xml += '    <priority>0.8</priority>\n';
            xml += '  </url>\n';
        });

        categories.forEach(category => {
            xml += '  <url>\n';
            xml += `    <loc>${protocol}://${domain}/category/${category.id}</loc>\n`;
            xml += '    <changefreq>weekly</changefreq>\n';
            xml += '    <priority>0.7</priority>\n';
            xml += '  </url>\n';
        });

        xml += '</urlset>';

        res.type('application/xml');
        res.send(xml);
    } catch (error) {
        logger.error(`Ошибка при генерации sitemap: ${error.message}`);
        res.status(500).send('Ошибка генерации sitemap');
    }
});

app.get('/api/server-time', (req, res) => {
    const now = new Date();
    res.json({
        utc: now.toISOString(),
        moscow: now.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' }),
        timezone: process.env.TZ,
        offset: now.getTimezoneOffset()
    });
});

app.use('/api', router);

app.use((req, res, next) => {
    if (res.headersSent) {
        return;
    }
    next();
});

const distDir = path.join(__dirname, '../dist');

app.get('/news/:id', async (req, res, next) => {
    // Логируем, что маршрут вызван
    logger.info(`📍 Маршрут /news/:id вызван для ${req.path}, UA: ${req.headers['user-agent']?.substring(0, 50) || 'нет'}, IP: ${getClientIP(req)}`);
    
    // Вызываем botHandler
    await botHandler(req, res, (err) => {
        // Если botHandler вызвал next() (не обработал запрос), продолжаем дальше
        if (err) {
            logger.error(`❌ Ошибка в botHandler: ${err.message}`);
            return next(err);
        }
        // Если botHandler отправил ответ (для ботов), ничего не делаем
        if (res.headersSent) {
            logger.info(`✅ botHandler отправил ответ для ${req.path}`);
            return;
        }
        // Если botHandler не обработал запрос, продолжаем дальше
        logger.info(`⏭️ botHandler не обработал запрос ${req.path}, продолжаем дальше`);
        next();
    });
});

// Затем добавляем botHandler как общий middleware для остальных случаев
app.use(botHandler);

app.use(express.static(distDir));

app.use((err, req, res, next) => {
    if (err.code === 'EBADCSRFTOKEN') {
        return res.status(403).json({ error: 'Недействительный CSRF токен' });
    }
    next(err);
});

app.use((err, req, res, next) => {
    if (err.status === 429) {
        return res.status(429).json({
            status: 'error',
            message: 'Слишком много запросов. Пожалуйста, попробуйте позже.',
            retryAfter: err.retryAfter || null,
        });
    }

    const moscowTime = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
    logger.error(`[${moscowTime}] Ошибка: ${err.message}`);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

app.get('*', (req, res) => {
    // Логируем запросы к /news/:id, которые попали в fallback (не должны были)
    if (req.path.match(/^\/news\/(\d+)$/)) {
        logger.warn(`⚠️ Запрос к ${req.path} попал в fallback app.get('*') - botHandler не обработал! UA: ${req.headers['user-agent']?.substring(0, 50) || 'нет'}, IP: ${getClientIP(req)}`);
    }
    // Если botHandler уже отправил ответ (для ботов), не отправляем index.html
    if (!res.headersSent) {
        res.sendFile(path.join(distDir, 'index.html'));
    }
});

const startServer = async (retryCount = 0) => {
    const maxRetries = 5;
    const retryDelay = Math.min(1000 * Math.pow(2, retryCount), 30000); // Экспоненциальная задержка, максимум 30 секунд

    try {
        // Проверяем подключение к БД
        await sequelize.authenticate();
        const currentTime = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
        logger.info(`[${currentTime}] Подключение к базе данных установлено успешно.`);

        // Синхронизируем модели
        await ensureElectionsSchema(sequelize);
        if (process.env.NODE_ENV !== 'production') {
            await sequelize.sync();
        }
        await ensureNewsCategorySchema(sequelize);
        const moscowTime = new Date().toLocaleString('ru-RU', {
            timeZone: 'Europe/Moscow',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });

        logger.info(`[${moscowTime}] Все модели были синхронизированы с базой данных.`);

        // Запускаем сервер
        const server = useHttps ? https.createServer(credentials, app) : http.createServer(app);
        server.listen(PORT, () => {
            logger.info(`[${moscowTime}] ${useHttps ? 'HTTPS' : 'HTTP'} сервер запущен на порту ${PORT}`);
            logger.info(`🌐 Базовый URL: ${process.env.BASE_URL}`);
            logger.info(`🔗 CORS разрешен для: ${allowedOrigins.join(', ')}`);
            logger.info(`📊 Режим: ${process.env.NODE_ENV}`);
        });

    } catch (err) {
        const moscowTime = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
        logger.error(`[${moscowTime}] Ошибка при подключении к базе данных (попытка ${retryCount + 1}/${maxRetries + 1}): ${err.message}`);

        if (retryCount < maxRetries) {
            logger.info(`[${moscowTime}] Повторная попытка подключения через ${retryDelay / 1000} секунд...`);
            setTimeout(() => startServer(retryCount + 1), retryDelay);
        } else {
            logger.error(`[${moscowTime}] Превышено максимальное количество попыток подключения. Сервер не будет запущен.`);
            logger.error(`[${moscowTime}] Детали ошибки:`, err);

            // В продакшене можно отправить уведомление администратору
            if (process.env.NODE_ENV === 'production') {
                logger.error(`[${moscowTime}] КРИТИЧЕСКАЯ ОШИБКА: Сервер не может подключиться к базе данных!`);
            }

            process.exit(1);
        }
    }
};

startServer();