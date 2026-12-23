const ALLOWED_HOST_SUFFIXES = [
    'rutube.ru',
    'rutubelist.ru',
    'rtbcdn.ru',
    'vk.com',
    'vk.ru',
    'userapi.com',
    'vkuser.net',
    'mycdn.me',
    'okcdn.ru',
];

const isAllowedRemoteImageUrl = (rawUrl) => {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch (error) {
        return false;
    }

    if (parsed.protocol !== 'https:') {
        return false;
    }

    if (parsed.username || parsed.password) {
        return false;
    }

    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!host || host === 'localhost' || host.endsWith('.local')) {
        return false;
    }

    if (host.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
        return false;
    }

    return ALLOWED_HOST_SUFFIXES.some(
        (suffix) => host === suffix || host.endsWith(`.${suffix}`),
    );
};

module.exports = {
    isAllowedRemoteImageUrl,
};
