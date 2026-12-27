import multer from 'multer';

export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
export const MAX_FILES_PER_UPLOAD = 5;

// Files are held in memory (at most 5 x 5 MB per request) so we can inspect their real
// content before anything is written to disk. Limits stop oversized or malformed requests early.
export const uploadFiles = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_FILES_PER_UPLOAD,
    fields: 5,
    fieldSize: 1024,
    parts: 10,
  },
}).array('files', MAX_FILES_PER_UPLOAD);