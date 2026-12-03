import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';

const devCertificate = {
    key: path.resolve(__dirname, './server/cf/private-key.pem'),
    cert: path.resolve(__dirname, './server/cf/certificate.pem'),
    ca: path.resolve(__dirname, './server/cf/csr.pem'),
};

const readDevHttps = () => {
    if (Object.values(devCertificate).some((filePath) => !fs.existsSync(filePath))) {
        return undefined;
    }

    return {
        key: fs.readFileSync(devCertificate.key),
        cert: fs.readFileSync(devCertificate.cert),
        ca: fs.readFileSync(devCertificate.ca),
    };
};

export default defineConfig(({ command }) => ({
    plugins: [react()],
    server: {
        https: command === 'serve' ? readDevHttps() : undefined,
        host: 'localhost',
        port: 5173,
        headers: {
            'Content-Security-Policy':
                "frame-src 'self' blob: https://www.youtube.com https://www.youtu.be https://www.youtube-nocookie.com https://rutube.ru https://rutube.ru/play/embed https://player.smotrim.ru https://embed.smotrim.ru https://vk.com https://vk.ru https://vkvideo.ru https://m.vk.com https://localhost:5000",
        },
    },
    define: {
        global: {},
    },
    resolve: {
        alias: {
            '@app': path.resolve(__dirname, './src/app'),
            '@assets': path.resolve(__dirname, './src/assets'),
            '@pages': path.resolve(__dirname, './src/pages'),
            '@widgets': path.resolve(__dirname, './src/widgets'),
            '@features': path.resolve(__dirname, './src/features'),
            '@entities': path.resolve(__dirname, './src/entities'),
            '@shared': path.resolve(__dirname, './src/shared'),
        },
    },
    css: {
        preprocessorOptions: {
            scss: {
                api: 'modern-compiler',
                additionalData: `@use '@shared/styles/variables' as *;`,
            },
        },
    },
}));
