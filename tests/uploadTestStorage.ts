import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const uploadDirectory = mkdtempSync(join(tmpdir(), 'cdn-upload-test-'))
process.env.CDN_STORAGE_DIR = uploadDirectory
process.env.CDN_MIN_FREE_BYTES = '1'
