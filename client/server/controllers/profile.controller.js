const path = require('path');
const { Profile, User } = require('../models');
const { unlinkUploadRelative } = require('../utils/safePath');

const SAFE_USER_ATTRIBUTES = ['id', 'username', 'avatarUrl', 'createdAt'];
const SAFE_FILENAME = /^[A-Za-z0-9._-]+$/;

const canManageProfile = (req, profile) =>
    Boolean(req.user && (req.user.isAdmin || req.user.id === profile.userId));

const publicProfile = (profile) => {
    const plain = profile.toJSON();
    if (plain.user) {
        plain.user = SAFE_USER_ATTRIBUTES.reduce((user, field) => {
            if (plain.user[field] !== undefined) {
                user[field] = plain.user[field];
            }
            return user;
        }, {});
    }
    return plain;
};

const avatarFilename = (value) => {
    if (!value || typeof value !== 'string') {
        return null;
    }
    const filename = path.basename(value);
    if (!SAFE_FILENAME.test(filename) || filename.includes('..')) {
        return null;
    }
    return filename;
};

exports.createProfile = async (req, res) => {
    const requestedUserId = Number(req.body.userId);
    const userId = req.user.isAdmin && requestedUserId ? requestedUserId : req.user.id;
    const filename = avatarFilename(req.body.avatarUrl);
    const bio = typeof req.body.bio === 'string' ? req.body.bio.slice(0, 2000) : null;

    if (req.body.avatarUrl && !filename) {
        return res.status(400).json({ error: 'Недопустимое имя файла аватара' });
    }

    try {
        const userExists = await User.findByPk(userId, { attributes: ['id'] });
        if (!userExists) {
            return res.status(400).json({ error: 'Пользователь не существует' });
        }

        const profile = await Profile.create({
            userId,
            avatarUrl: filename ? `uploads/avatars/${filename}` : null,
            bio,
        });
        res.status(201).json(publicProfile(profile));
    } catch (err) {
        res.status(500).json({ error: 'Ошибка создания профиля' });
    }
};

exports.getProfileById = async (req, res) => {
    try {
        const profile = await Profile.findByPk(req.params.id, {
            include: [
                {
                    model: User,
                    as: 'user',
                    attributes: SAFE_USER_ATTRIBUTES,
                },
            ],
        });

        if (!profile) {
            return res.status(404).json({ error: 'Профиль не найден' });
        }

        if (!canManageProfile(req, profile)) {
            return res.status(403).json({ error: 'Доступ запрещен' });
        }

        res.json({ profile: publicProfile(profile) });
    } catch (err) {
        res.status(500).json({ error: 'Ошибка получения профиля' });
    }
};

exports.updateProfile = async (req, res) => {
    try {
        const profile = await Profile.findByPk(req.params.id);

        if (!profile) {
            return res.status(404).json({ error: 'Профиль не найден' });
        }

        if (!canManageProfile(req, profile)) {
            return res.status(403).json({ error: 'Доступ запрещен' });
        }

        const updates = {};
        if (typeof req.body.bio === 'string') {
            updates.bio = req.body.bio.slice(0, 2000);
        }

        if (req.body.avatarUrl) {
            const filename = avatarFilename(req.body.avatarUrl);
            if (!filename) {
                return res.status(400).json({ error: 'Недопустимое имя файла аватара' });
            }
            if (profile.avatarUrl) {
                unlinkUploadRelative(profile.avatarUrl);
            }
            updates.avatarUrl = `uploads/avatars/${filename}`;
        }

        await profile.update(updates);
        res.status(200).json({ message: 'Профиль успешно обновлен', profile: publicProfile(profile) });
    } catch (err) {
        res.status(500).json({ error: 'Ошибка обновления профиля' });
    }
};

exports.deleteProfile = async (req, res) => {
    try {
        const profile = await Profile.findByPk(req.params.id);

        if (!profile) {
            return res.status(404).json({ error: 'Профиль не найден' });
        }

        if (!canManageProfile(req, profile)) {
            return res.status(403).json({ error: 'Доступ запрещен' });
        }

        unlinkUploadRelative(profile.avatarUrl);
        await profile.destroy();
        res.status(200).json({ message: 'Профиль успешно удален' });
    } catch (err) {
        res.status(500).json({ error: 'Ошибка удаления профиля' });
    }
};
