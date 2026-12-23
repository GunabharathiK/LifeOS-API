/** File types used by My Files and Google Drive. This table is the only place to add an accepted upload type. */
export const UPLOAD_TYPES = {
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain', csv: 'text/csv',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', zip: 'application/zip',
};
export const GOOGLE = 'application/vnd.google-apps.';
export const FOLDER = `${GOOGLE}folder`;

/** In the order "sort by type" shows them. A kind lists exact types, or prefixes of types. */
export const KINDS = {
  archive: { types: ['application/zip', 'application/x-zip-compressed', 'application/vnd.rar', 'application/x-rar', 'application/x-7z-compressed', 'application/gzip', 'application/x-tar'] },
  media: { prefixes: ['audio/', 'video/'] },
  document: { types: [UPLOAD_TYPES.doc, UPLOAD_TYPES.docx, `${GOOGLE}document`, 'application/vnd.oasis.opendocument.text', 'application/rtf', 'text/rtf'] },
  image: { prefixes: ['image/'] },
  pdf: { types: ['application/pdf'] },
  presentation: { types: [UPLOAD_TYPES.ppt, UPLOAD_TYPES.pptx, `${GOOGLE}presentation`, 'application/vnd.oasis.opendocument.presentation'] },
  spreadsheet: { types: [UPLOAD_TYPES.xls, UPLOAD_TYPES.xlsx, UPLOAD_TYPES.csv, `${GOOGLE}spreadsheet`, 'application/vnd.oasis.opendocument.spreadsheet'] },
  text: { types: ['text/plain', 'text/markdown'] },
  other: {},
};
export const KIND_NAMES = Object.keys(KINDS);
export const kindOf = (mimeType) => (mimeType === FOLDER ? 'folder' : KIND_NAMES.find((k) => KINDS[k].types?.includes(mimeType) || KINDS[k].prefixes?.some((p) => mimeType.startsWith(p))) ?? 'other');
export const extensionOf = (name) => /\.([a-z\d]{1,10})$/i.exec(name)?.[1].toLowerCase() ?? '';
