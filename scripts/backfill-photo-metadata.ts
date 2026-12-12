import { readFile } from 'node:fs/promises'
import run from '#db'
import { storagePath } from '#utils/fileStorage.ts'
import { readPhotoMetadata } from '#utils/photoMetadata.ts'

const files = await run(`SELECT id,type,storage_key FROM files
    WHERE photo_taken_at IS NULL AND deleted_at IS NULL AND purge_started_at IS NULL
      AND type IN ('image/jpeg','image/png','image/webp','image/avif','image/heic','image/heif','image/tiff')`)
let recovered = 0
for (const file of files.rows) {
    try {
        const data = file.storage_key
            ? await readFile(storagePath(file.storage_key))
            : (await run('SELECT data FROM files WHERE id=$1 AND photo_taken_at IS NULL', [file.id])).rows[0]?.data
        if (!data) continue
        const metadata = readPhotoMetadata(data, file.type)
        if (!metadata.photoTakenAt) continue
        const updated = await run(`UPDATE files SET photo_taken_at=$2,photo_taken_offset_minutes=$3,
                location_label=COALESCE(location_label,$4),latitude=COALESCE(latitude,$5),longitude=COALESCE(longitude,$6)
            WHERE id=$1 AND photo_taken_at IS NULL AND deleted_at IS NULL AND purge_started_at IS NULL`,
        [file.id, metadata.photoTakenAt, metadata.photoTakenOffsetMinutes, metadata.locationLabel,
            metadata.latitude, metadata.longitude])
        recovered += updated.rowCount || 0
    } catch {
        // Continue past an unreadable legacy file so other embedded dates can be recovered.
    }
}
console.log(`Checked ${files.rowCount || 0} files; recovered ${recovered} embedded capture dates.`)
