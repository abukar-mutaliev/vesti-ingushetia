const { sanitizeNewsHtml } = require('../utils/sanitizeNewsHtml');
const path = require('path');
const fs = require('fs');
const logger = require('../logger');
const { News, Media, User } = require('../models');
const sharp = require('sharp');
const { isYandexBotIP, getClientIP } = require('../utils/yandexIPWhitelist');

const formatMediaUrls = (newsItem, baseUrl) => {
    const newsObj = newsItem.toJSON();
    if (newsObj.mediaFiles) {
        newsObj.mediaFiles = newsObj.mediaFiles.map((media) => {
            const mediaObj = { ...media };
            if (/^https?:\/\//i.test(mediaObj.url)) {
                mediaObj.url = mediaObj.url;
            } else {
                mediaObj.url = mediaObj.url.startsWith(baseUrl)
                    ? mediaObj.url
                    : `${baseUrl}/${mediaObj.url}`;
            }
            return mediaObj;
        });
    }
    return newsObj;
};

const getLargestValidImage = async (mediaFiles, baseUrl) => {
    if (!mediaFiles || mediaFiles.length === 0) {
        return null;
    }

    const images = mediaFiles.filter(m => m.type === 'image');
    if (images.length === 0) {
        return null;
    }

    // Сначала пробуем найти изображение с валидными размерами
    for (const image of images) {
        // Формируем полный URL для изображения
        let imageUrl = image.url;
        if (!imageUrl.startsWith('http')) {
            if (imageUrl.startsWith('/')) {
                imageUrl = `${baseUrl}${imageUrl}`;
            } else {
                imageUrl = `${baseUrl}/${imageUrl}`;
            }
        }

        // Пробуем найти файл в разных местах
        const filename = path.basename(image.url);
        const pathVariants = [
            path.join(__dirname, '../../../uploads/images', filename),
            path.join(__dirname, '../../uploads/images', filename),
        ];

        // Если путь относительный, пробуем найти по полному пути
        if (!image.url.startsWith('/') && !image.url.startsWith('http')) {
            const relativePath = path.join(__dirname, '../../..', image.url);
            pathVariants.push(relativePath);
        }

        let imagePath = null;
        for (const variant of pathVariants) {
            if (fs.existsSync(variant)) {
                imagePath = variant;
                break;
            }
        }

        try {
            if (imagePath && fs.existsSync(imagePath)) {
                const metadata = await sharp(imagePath).metadata();

                // Принимаем изображения любого размера (требования Яндекс могут быть разными)
                return {
                    url: imageUrl,
                    length: metadata.size || 0,
                    type: metadata.format ? `image/${metadata.format}` : 'image/jpeg'
                };
            }
        } catch (error) {
            logger.warn(`Ошибка проверки изображения ${imageUrl}: ${error.message}`);
        }
    }

    // Если не нашли локальный файл, возвращаем первое изображение с URL
    if (images.length > 0) {
        const firstImage = images[0];
        let imageUrl = firstImage.url;
        if (!imageUrl.startsWith('http')) {
            if (imageUrl.startsWith('/')) {
                imageUrl = `${baseUrl}${imageUrl}`;
            } else {
                imageUrl = `${baseUrl}/${imageUrl}`;
            }
        }
        logger.info(`Используем изображение без локальной проверки: ${imageUrl}`);
        return {
            url: imageUrl,
            length: 0,
            type: 'image/jpeg'
        };
    }

    return null;
};

const botHandler = async (req, res, next) => {
    // Сначала проверяем, является ли это запросом к новости
    const newsMatch = req.path.match(/^\/news\/(\d+)$/);
    if (!newsMatch) {
        return next();
    }

    const newsId = newsMatch[1];
    const userAgent = req.headers['user-agent'] || '';
    const userAgentLower = userAgent.toLowerCase();
    const clientIP = getClientIP(req);
    
    // Логируем ВСЕ запросы к /news/:id для диагностики (временно)
    logger.info(`🔍 botHandler вызван для /news/${newsId}, UA: ${userAgent.substring(0, 80)}, IP: ${clientIP}`);

    // Проверяем по User-Agent (расширенный список для ботов Яндекса)
    const isBotByUA = userAgentLower.includes('bot') ||
        userAgentLower.includes('spider') ||
        userAgentLower.includes('crawler') ||
        userAgentLower.includes('yandex') ||
        userAgentLower.includes('googlebot');
    
    // Проверяем по IP-адресу (новые роботы Яндекса)
    const isYandexIP = isYandexBotIP(clientIP);

    if (!isBotByUA && !isYandexIP) {
        logger.info(`⏭️ Пропускаем запрос /news/${newsId} - не бот`);
        return next();
    }

    // Логируем обработку бота
    logger.info(`🤖 Bot detected: ${userAgent.substring(0, 80)} (IP: ${clientIP}) - Processing news ${newsId}`);

    try {
        const news = await News.findByPk(newsId, {
            include: [
                { model: Media, as: 'mediaFiles' },
                { 
                    model: User, 
                    as: 'authorDetails',
                    attributes: ['id', 'username']
                }
            ],
        });
        if (!news) {
            logger.warn(`Новость ${newsId} не найдена`);
            return next();
        }

        const baseUrl = process.env.BASE_URL || `https://${req.get('host')}`;
        const modifiedNews = formatMediaUrls(news, baseUrl);

        let imageData = await getLargestValidImage(modifiedNews.mediaFiles, baseUrl);
        if (!imageData) {
            const defaultImagePath = path.join(__dirname, '../../public/default.png');
            if (fs.existsSync(defaultImagePath)) {
                const metadata = await sharp(defaultImagePath).metadata();
                imageData = {
                    url: `${baseUrl}/default.png`,
                    length: metadata.size,
                    type: 'image/png'
                };
                if (metadata.width < 400 || metadata.height < 800) {
                    logger.warn(`Дефолтное изображение ${defaultImagePath} не соответствует требованиям: ${metadata.width}x${metadata.height}`);
                }
            } else {
                logger.error(`Дефолтное изображение не найдено: ${defaultImagePath}`);
                imageData = {
                    url: `${baseUrl}/default.png`,
                    length: '35878',
                    type: 'image/png'
                };
            }
        }

        const imageUrl = imageData.url;
        const imageLength = imageData.length;
        const imageType = imageData.type;
        const author = modifiedNews.authorDetails?.username || 'Редакция';
        const publishDate = modifiedNews.publishDate || modifiedNews.createdAt;
        
        // Получаем контент новости
        const newsContent = modifiedNews.content || '';
        
        // Получаем чистый текст для мета-тегов (убираем HTML теги)
        const plainContent = newsContent.replace(/<[^>]*>?/gm, '').replace(/\s+/g, ' ').trim() || '';
        
        // Описание для мета-тегов (первые 150-160 символов)
        const description = plainContent.length > 0 
            ? plainContent.substring(0, 160).trim() 
            : modifiedNews.title.substring(0, 150);
        
        // Логируем информацию о контенте для диагностики
        logger.info(`📄 Контент новости ${newsId}: длина HTML=${newsContent.length}, длина текста=${plainContent.length}, описание=${description.substring(0, 50)}...`);

        const seoHtmlPath = path.join(__dirname, '../../public/seo.html');
        if (!fs.existsSync(seoHtmlPath)) {
            logger.error(`SEO-шаблон не найден: ${seoHtmlPath}`);
            return next();
        }

        let htmlTemplate = fs.readFileSync(seoHtmlPath, 'utf8');

        // Экранируем HTML для безопасной вставки в мета-теги
        const escapeHtml = (text) => {
            if (!text) return '';
            return String(text)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#039;');
        };

        htmlTemplate = htmlTemplate
            .replace(/%TITLE%/g, escapeHtml(modifiedNews.title))
            .replace(/%DESCRIPTION%/g, escapeHtml(description))
            .replace(/%FULLTEXT%/g, escapeHtml(plainContent))
            .replace(/%NEWS_ID%/g, newsId)
            .replace(/%IMAGE_URL%/g, escapeHtml(imageUrl))
            .replace(/%IMAGE_LENGTH%/g, imageLength)
            .replace(/%IMAGE_TYPE%/g, imageType)
            .replace(/%PUBLISH_DATE%/g, publishDate ? new Date(publishDate).toISOString() : new Date().toISOString())
            .replace(/%AUTHOR%/g, escapeHtml(author))
            .replace(/%CONTENT%/g, sanitizeNewsHtml(newsContent) || '<p>Контент недоступен</p>')
            .replace(/%BASE_URL%/g, escapeHtml(baseUrl))
            .replace(/%PUBLISHER_MARKUP%/g, `
                <div itemprop="publisher" itemscope itemtype="http://schema.org/Organization">
                    <meta itemprop="name" content="Вести Ингушетии" />
                    <div itemprop="logo" itemscope itemtype="http://schema.org/ImageObject">
                        <meta itemprop="url" content="${baseUrl}/logo.png" />
                    </div>
                </div>
            `)
            .replace(/%[A-Z_]+%/g, '');

        logger.info(`✅ SEO HTML generated for news ${newsId}, content length: ${newsContent.length} chars, HTML template size: ${htmlTemplate.length} chars`);
        
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(htmlTemplate);
    } catch (error) {
        logger.error(`Ошибка в botHandler: ${error.message}`);
        return next();
    }
};

module.exports = botHandler;