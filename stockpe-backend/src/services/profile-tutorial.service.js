const pool = require("../config/database");
const media = require("./tutorial-media.service");

function publicFields(row) {
    return {
        id: row.id,
        key: row.tutorial_key,
        title: row.title,
        description: row.description,
        icon: row.icon_name,
        accent: row.accent_color,
        background: row.background_color,
        hasVideo: Boolean(row.video_object_key),
        videoDurationSeconds: row.video_duration_seconds === null ? null : Number(row.video_duration_seconds),
        displayOrder: Number(row.display_order),
    };
}

function text(value, maximum) {
    return String(value || "").trim().slice(0, maximum);
}

async function listPublishedTutorials() {
    const result = await pool.query(
        `SELECT id, tutorial_key, title, description, icon_name, accent_color, background_color, video_object_key, video_duration_seconds, display_order
         FROM profile_tutorials
         WHERE is_published=TRUE
         ORDER BY display_order ASC, created_at ASC`,
    );
    return result.rows.map(publicFields);
}

async function listTutorialsForAdmin() {
    const result = await pool.query(
        `SELECT id, tutorial_key, title, description, icon_name, accent_color, background_color, video_object_key, video_content_type, video_size_bytes, video_duration_seconds, display_order, is_published, created_at, updated_at
         FROM profile_tutorials
         ORDER BY display_order ASC, created_at ASC`,
    );
    return result.rows.map((row) => ({ ...publicFields(row), isPublished: row.is_published, createdAt: row.created_at, updatedAt: row.updated_at }));
}

async function updateTutorial({ key, input }) {
    const tutorialKey = text(key, 80).toLowerCase();
    const title = text(input.title, 120);
    const description = text(input.description, 500);
    const icon = text(input.icon, 80);
    const accent = text(input.accent, 20);
    const background = text(input.background, 20);
    const displayOrder = Number(input.displayOrder);
    const isPublished = typeof input.isPublished === "boolean" ? input.isPublished : true;

    if (!tutorialKey || !title || !description || !icon || !accent || !background || !Number.isInteger(displayOrder)) {
        const error = new Error("key, title, description, icon, accent, background and integer displayOrder are required");
        error.statusCode = 400;
        error.isOperational = true;
        throw error;
    }

    const result = await pool.query(
        `INSERT INTO profile_tutorials
            (tutorial_key,title,description,icon_name,accent_color,background_color,display_order,is_published)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (tutorial_key) DO UPDATE SET
            title=EXCLUDED.title,
            description=EXCLUDED.description,
            icon_name=EXCLUDED.icon_name,
            accent_color=EXCLUDED.accent_color,
            background_color=EXCLUDED.background_color,
            display_order=EXCLUDED.display_order,
            is_published=EXCLUDED.is_published,
            updated_at=NOW()
         RETURNING id,tutorial_key,title,description,icon_name,accent_color,background_color,video_object_key,video_content_type,video_size_bytes,video_duration_seconds,display_order,is_published,created_at,updated_at`,
        [tutorialKey, title, description, icon, accent, background, displayOrder, isPublished],
    );
    const row = result.rows[0];
    return { ...publicFields(row), isPublished: row.is_published, createdAt: row.created_at, updatedAt: row.updated_at };
}

async function requestVideoUpload({ key, input }) {
    const tutorialKey = text(key, 80).toLowerCase();
    const tutorial = await pool.query("SELECT tutorial_key FROM profile_tutorials WHERE tutorial_key=$1", [tutorialKey]);
    if (!tutorial.rows[0]) throw Object.assign(new Error("Tutorial not found"), { statusCode: 404, isOperational: true });
    return media.createUpload({ tutorialKey, contentType: input.contentType, contentLength: input.contentLength, filename: input.filename });
}

async function completeVideoUpload({ key, input }) {
    const tutorialKey = text(key, 80).toLowerCase();
    const objectKey = text(input.objectKey, 500);
    const contentType = text(input.contentType, 100).toLowerCase();
    const contentLength = Number(input.contentLength);
    if (!objectKey || !contentType || !Number.isSafeInteger(contentLength)) throw Object.assign(new Error("objectKey, contentType and contentLength are required"), { statusCode: 400, isOperational: true });
    const verified = await media.verifyUpload({ objectKey, expectedContentType: contentType, expectedContentLength: contentLength });
    const result = await pool.query(
        `UPDATE profile_tutorials
         SET video_object_key=$2, video_content_type=$3, video_size_bytes=$4, updated_at=NOW()
         WHERE tutorial_key=$1
         RETURNING id,tutorial_key,title,description,icon_name,accent_color,background_color,video_object_key,video_content_type,video_size_bytes,video_duration_seconds,display_order,is_published,created_at,updated_at`,
        [tutorialKey, verified.objectKey, verified.contentType, verified.contentLength],
    );
    if (!result.rows[0]) throw Object.assign(new Error("Tutorial not found"), { statusCode: 404, isOperational: true });
    const row = result.rows[0];
    return { ...publicFields(row), isPublished: row.is_published, createdAt: row.created_at, updatedAt: row.updated_at };
}

async function getPlayback({ key }) {
    const tutorialKey = text(key, 80).toLowerCase();
    const result = await pool.query("SELECT video_object_key FROM profile_tutorials WHERE tutorial_key=$1 AND is_published=TRUE", [tutorialKey]);
    if (!result.rows[0]) throw Object.assign(new Error("Tutorial not found"), { statusCode: 404, isOperational: true });
    return media.createPlaybackUrl({ objectKey: result.rows[0].video_object_key });
}

module.exports = { completeVideoUpload, getPlayback, listPublishedTutorials, listTutorialsForAdmin, requestVideoUpload, updateTutorial };
