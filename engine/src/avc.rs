//! Some decoders reject a second slice with the same frame_num. For progressive
//! Baseline streams with picture order type 2, we can advance just frame_num.
//! The P-slice's prediction data then survives repeated use unchanged.

#[derive(Clone, Copy)]
pub struct Sequence {
    bits: usize,
    next: u32,
}

fn units(bytes: &[u8]) -> impl Iterator<Item = (usize, usize)> + '_ {
    let starts = bytes
        .windows(3)
        .enumerate()
        .filter(|(_, marker)| *marker == [0, 0, 1])
        .map(|(i, _)| i + 3)
        .chain(std::iter::once(bytes.len() + 3));
    starts
        .scan(None, |previous, end| {
            Some(previous.replace(end).map(|start| (start, end - 3)))
        })
        .flatten()
        .filter(|(start, end)| start < end)
}

struct Reader<'a> {
    bytes: &'a [u8],
    offset: usize,
}

impl Reader<'_> {
    fn bit(&mut self) -> Option<u32> {
        let byte = self.bytes.get(self.offset / 8)?;
        let bit = (byte >> (7 - self.offset % 8)) & 1;
        self.offset += 1;
        Some(bit.into())
    }

    fn unsigned(&mut self) -> Option<u32> {
        let mut zeros = 0;
        while self.bit()? == 0 {
            zeros += 1;
            if zeros > 30 {
                return None;
            }
        }
        let mut value = 1;
        for _ in 0..zeros {
            value = value * 2 + self.bit()?;
        }
        Some(value - 1)
    }
}

impl Sequence {
    pub fn from_key(bytes: &[u8]) -> Option<Self> {
        let (start, end) = units(bytes).find(|&(i, _)| bytes[i] & 31 == 7)?;
        let sps = bytes.get(start..end)?;
        if sps.get(1) != Some(&66) {
            return None;
        }
        let mut reader = Reader {
            bytes: sps,
            offset: 32,
        };
        reader.unsigned()?; // sequence parameter set ID
        let bits = reader.unsigned()?.checked_add(4)? as usize;
        if bits > 16 || reader.unsigned()? != 2 {
            return None;
        }
        reader.unsigned()?; // max_num_ref_frames
        reader.bit()?; // gaps_in_frame_num_value_allowed_flag
        reader.unsigned()?; // width in macroblocks
        reader.unsigned()?; // height in map units
        if reader.bit()? != 1 {
            return None;
        }
        Some(Self { bits, next: 1 })
    }

    pub fn advance(&mut self, count: u32) {
        self.next += count;
    }

    pub fn rewrite(&self, bytes: &[u8], index: u32) -> Option<Vec<u8>> {
        let mut result = Vec::with_capacity(bytes.len());
        let mut copied = 0;
        for (start, end) in units(bytes) {
            if bytes[start] & 31 != 1 {
                continue;
            }
            result.extend_from_slice(&bytes[copied..=start]);
            let slice = bytes.get(start + 1..end)?;
            let mut raw = Vec::with_capacity(slice.len());
            let mut zeros = 0;
            for &byte in slice {
                if zeros == 2 && byte == 3 {
                    zeros = 0;
                    continue;
                }
                zeros = if byte == 0 { zeros + 1 } else { 0 };
                raw.push(byte);
            }
            let mut reader = Reader {
                bytes: &raw,
                offset: 0,
            };
            reader.unsigned()?; // first macroblock
            if reader.unsigned()? % 5 != 0 {
                return None;
            }
            reader.unsigned()?; // picture parameter set ID
            let number = self.next + index;
            let offset = reader.offset;
            for bit in 0..self.bits {
                let position = offset + bit;
                let byte = raw.get_mut(position / 8)?;
                let mask = 1 << (7 - position % 8);
                *byte &= !mask;
                if number & (1 << (self.bits - bit - 1)) != 0 {
                    *byte |= mask;
                }
            }
            zeros = 0;
            for byte in raw {
                if zeros == 2 && byte <= 3 {
                    result.push(3);
                    zeros = 0;
                }
                zeros = if byte == 0 { zeros + 1 } else { 0 };
                result.push(byte);
            }
            copied = end;
        }
        result.extend_from_slice(&bytes[copied..]);
        Some(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_every_slice_and_preserves_escaped_bytes() {
        let key = [
            0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x1f, 0x8c, 0x68, 5, 0, 0x5b, 0xa6,
        ];
        let mut seq = Sequence::from_key(&key).unwrap();
        assert_eq!(seq.bits, 15);
        let delta = [
            0, 0, 1, 0x61, 0xe0, 0, 0x7e, 0, 0, 3, 1, 0, 0, 0, 1, 0x61, 0xe0, 0, 0x7e,
        ];
        let mut expected = delta;
        expected[6] = 0xbe;
        expected[18] = 0xbe;
        assert_eq!(seq.rewrite(&delta, 1).unwrap(), expected);
        seq.advance(1);
        assert_eq!(seq.rewrite(&delta, 0).unwrap(), expected);
        assert!(seq.rewrite(&delta[..5], 1).is_none());
        assert!(Sequence::from_key(&key[..6]).is_none());
    }
}
