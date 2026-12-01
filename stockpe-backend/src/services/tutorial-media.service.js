const crypto = require("crypto");
const path = require("path");
const { S3Client, HeadObjectCommand, PutObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const UPLOAD_TTL_SECONDS = 10 * 60;
const PLAYBACK_TTL_SECONDS = 5 * 60;
const ALLOWED_VIDEO_TYPES = new Set(["video/mp4"]);

function operationalError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.isOperational = true;
  return error;
}

function readConfig(env = process.env) {
  const bucket = String(env.TUTORIAL_MEDIA_BUCKET || "").trim();
  const region = String(env.AWS_REGION || env.AWS_DEFAULT_REGION || "").trim();
  const prefix = String(env.TUTORIAL_MEDIA_PREFIX || "tutorials").trim().replace(/^\/+|\/+$/g, "");
  if (!bucket || !region) throw operationalError("Tutorial media storage is not configured", 503);
  return { bucket, region, prefix: prefix || "tutorials" };
}

function getClient(config) {
  // On AWS, use the instance/task IAM role. Do not put AWS keys in .env or the database.
  return new S3Client({ region: config.region });
}

function validateUpload({ tutorialKey, contentType, contentLength, filename }) {
  const safeKey = String(tutorialKey || "").trim().toLowerCase();
  const type = String(contentType || "").trim().toLowerCase();
  const size = Number(contentLength);
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(safeKey)) throw operationalError("Invalid tutorial key");
  if (!ALLOWED_VIDEO_TYPES.has(type)) throw operationalError("Only MP4 tutorial videos are allowed");
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_VIDEO_BYTES) throw operationalError("Video must be between 1 byte and 500 MB");
  if (filename && path.extname(String(filename)).toLowerCase() !== ".mp4") throw operationalError("Video filename must use the .mp4 extension");
  return { safeKey, type, size };
}

function buildObjectKey(config, tutorialKey) {
  return `${config.prefix}/${tutorialKey}/${Date.now()}-${crypto.randomUUID()}.mp4`;
}

async function createUpload({ tutorialKey, contentType, contentLength, filename, env = process.env }) {
  const config = readConfig(env);
  const validated = validateUpload({ tutorialKey, contentType, contentLength, filename });
  const objectKey = buildObjectKey(config, validated.safeKey);
  const command = new PutObjectCommand({
    Bucket: config.bucket,
    Key: objectKey,
    ContentType: validated.type,
    ContentLength: validated.size,
    Metadata: { "tutorial-key": validated.safeKey },
    ServerSideEncryption: "AES256",
  });
  const uploadUrl = await getSignedUrl(getClient(config), command, { expiresIn: UPLOAD_TTL_SECONDS });
  return { objectKey, uploadUrl, expiresInSeconds: UPLOAD_TTL_SECONDS, contentType: validated.type, contentLength: validated.size };
}

async function verifyUpload({ objectKey, expectedContentType, expectedContentLength, env = process.env }) {
  const config = readConfig(env);
  const object = await getClient(config).send(new HeadObjectCommand({ Bucket: config.bucket, Key: objectKey }));
  if (object.ContentType !== expectedContentType || Number(object.ContentLength) !== Number(expectedContentLength)) {
    throw operationalError("Uploaded video validation failed", 400);
  }
  return { objectKey, contentType: object.ContentType, contentLength: Number(object.ContentLength) };
}

async function createPlaybackUrl({ objectKey, env = process.env }) {
  if (!objectKey) throw operationalError("No tutorial video has been published", 404);
  const config = readConfig(env);
  const playbackUrl = await getSignedUrl(getClient(config), new GetObjectCommand({ Bucket: config.bucket, Key: objectKey }), { expiresIn: PLAYBACK_TTL_SECONDS });
  return { playbackUrl, expiresInSeconds: PLAYBACK_TTL_SECONDS };
}

module.exports = { createUpload, verifyUpload, createPlaybackUrl, MAX_VIDEO_BYTES, ALLOWED_VIDEO_TYPES };
