const fs = require('fs');

const startsWith = (buffer, bytes) =>
    buffer.length >= bytes.length &&
    bytes.every((byte, index) => buffer[index] === byte);

const hasVideoSignature = (buffer) => {
    if (buffer.length < 12) {
        return false;
    }

    if (startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3])) {
        return true;
    }

    const riff = buffer.toString('ascii', 0, 4) === 'RIFF';
    const avi = buffer.toString('ascii', 8, 12) === 'AVI ';
    if (riff && avi) {
        return true;
    }

    return buffer.toString('ascii', 4, 8) === 'ftyp';
};

const hasAudioSignature = (buffer) => {
    if (buffer.length < 12) {
        return false;
    }

    if (buffer.toString('ascii', 0, 3) === 'ID3') {
        return true;
    }

    if (buffer.toString('ascii', 0, 4) === 'OggS') {
        return true;
    }

    if (
        buffer.toString('ascii', 0, 4) === 'RIFF' &&
        buffer.toString('ascii', 8, 12) === 'WAVE'
    ) {
        return true;
    }

    return buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0;
};

const hasPdfSignature = (buffer) => buffer.toString('ascii', 0, 5) === '%PDF-';

const hasImageSignature = (buffer) => {
    if (startsWith(buffer, [0xff, 0xd8, 0xff])) {
        return true;
    }

    return startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
};

const signatures = {
    video: hasVideoSignature,
    audio: hasAudioSignature,
    pdf: hasPdfSignature,
    image: hasImageSignature,
};

const hasFileSignature = (buffer, kind) => {
    const check = signatures[kind];
    return Boolean(check && check(buffer));
};

const verifyUploadedFile = (file, kind) => {
    if (!file) {
        return true;
    }

    const buffer = fs.readFileSync(file.path);
    if (hasFileSignature(buffer, kind)) {
        return true;
    }

    if (fs.existsSync(file.path)) {
        fs.unlinkSync(file.path);
    }
    return false;
};

module.exports = {
    hasFileSignature,
    verifyUploadedFile,
};
