import {crc32, deflateSync} from 'node:zlib'

function word(value) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(value)
  return bytes
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  return Buffer.concat([word(data.length), body, word(crc32(body))])
}

// Draw in 16px toolbar coordinates, sampling each pixel to smooth curved edges.
function color(x, y) {
  const stroke = 0.68
  const rim = Math.abs(Math.hypot(x, y) - 7.16) <= stroke

  // Mirror a rounded chevron about both the face and eye centerlines.
  const dx = Math.abs(x) - 1.42
  const dy = Math.abs(y + 2.15)
  const t = Math.max(0, Math.min(1, (2.18 * dx + 1.22 * dy) / (2.18 ** 2 + 1.22 ** 2)))
  const eyes = Math.hypot(dx - 2.18 * t, dy - 1.22 * t) <= stroke

  // Open grin with a straight top edge and a semicircular lower lip.
  const lip = Math.hypot(Math.max(0, Math.abs(x) - 3.85), y - 1) <= stroke
  const grin = y >= 1 && Math.abs(Math.hypot(x, y - 1) - 3.85) <= stroke
  return rim || eyes || lip || grin ? [226, 123, 12] : null
}

export function smiley(size) {
  const pixels = Buffer.alloc(size * (1 + 4 * size))
  let offset = 0
  for (let y = 0; y < size; y++) {
    offset++ // PNG scanline filter "None"
    for (let x = 0; x < size; x++) {
      const sums = [0, 0, 0]
      let count = 0
      for (let i = 0; i < 16; i++) {
        const rgb = color((x * 16 + i % 4 * 4 + 2) / size - 8,
                          (y * 16 + Math.floor(i / 4) * 4 + 2) / size - 8)
        if (!rgb) continue
        count++
        for (let c = 0; c < 3; c++) sums[c] += rgb[c]
      }
      for (const sum of sums) pixels[offset++] = Math.round(sum / (count || 1))
      pixels[offset++] = Math.round(count * 255 / 16)
    }
  }
  const header = Buffer.concat([word(size), word(size), Buffer.from([8, 6, 0, 0, 0])])
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
}
