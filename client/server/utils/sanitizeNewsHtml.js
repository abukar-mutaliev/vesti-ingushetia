const sanitizeHtml = require('sanitize-html');

const sanitizeNewsHtml = (html) =>
    sanitizeHtml(html || '', {
        allowedTags: sanitizeHtml.defaults.allowedTags.concat([
            'img',
            'h1',
            'h2',
            'figure',
            'figcaption',
        ]),
        allowedAttributes: {
            a: ['href', 'name', 'target', 'rel'],
            img: ['src', 'alt', 'title', 'width', 'height'],
        },
        allowedSchemes: ['http', 'https', 'mailto'],
        allowProtocolRelative: false,
    });

module.exports = {
    sanitizeNewsHtml,
};
