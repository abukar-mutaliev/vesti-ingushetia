const fs = require('fs');
const path = require('path');

const getUploadRoot = () =>
    path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads'));

const isPathInside = (root, candidate) => {
    const resolvedRoot = path.resolve(root);
    const resolvedCandidate = path.resolve(candidate);
    const relative = path.relative(resolvedRoot, resolvedCandidate);
    return (
        relative === '' ||
        (!relative.startsWith(`..${path.sep}`) &&
            relative !== '..' &&
            !path.isAbsolute(relative))
    );
};

const unlinkIfFileInside = (root, candidate) => {
    const resolvedRoot = path.resolve(root);
    const resolvedCandidate = path.resolve(candidate);
    if (!isPathInside(resolvedRoot, resolvedCandidate)) {
        return false;
    }
    if (!fs.existsSync(resolvedCandidate)) {
        return false;
    }
    const stat = fs.statSync(resolvedCandidate);
    if (!stat.isFile()) {
        return false;
    }
    fs.unlinkSync(resolvedCandidate);
    return true;
};

const unlinkUploadRelative = (relativeUrl) => {
    if (!relativeUrl || typeof relativeUrl !== 'string') {
        return false;
    }

    const normalized = relativeUrl.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized.startsWith('uploads/')) {
        return false;
    }

    const uploadRoot = getUploadRoot();
    const filePath = path.resolve(uploadRoot, normalized.slice('uploads/'.length));
    return unlinkIfFileInside(uploadRoot, filePath);
};

module.exports = {
    getUploadRoot,
    isPathInside,
    unlinkIfFileInside,
    unlinkUploadRelative,
};
