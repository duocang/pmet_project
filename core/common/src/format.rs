//! The binary hit file, `fimohits/<ID>.bin`. All integers and floats are little
//! endian: a header, the motif name, a pool of NUL terminated sequence names,
//! then one fixed size record per hit.

pub const MAGIC: &[u8; 8] = b"PMETBN01";
pub const HEADER_LEN: usize = 24;
pub const RECORD_LEN: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Header {
    pub hits: u32,
    pub pool_len: u32,
    pub name_len: u32,
    /// The scan looked at the forward strand only (`--norc`), so a sequence
    /// offers one site per position instead of two.
    pub single_strand: bool,
}

/// Bit of the flag word that marks a single-strand scan.
const SINGLE_STRAND: u32 = 1;

impl Header {
    /// Magic, the three sizes and a word of flags.
    pub fn encode(&self) -> [u8; HEADER_LEN] {
        let mut out = [0; HEADER_LEN];
        out[..8].copy_from_slice(MAGIC);
        out[8..12].copy_from_slice(&self.hits.to_le_bytes());
        out[12..16].copy_from_slice(&self.pool_len.to_le_bytes());
        out[16..20].copy_from_slice(&self.name_len.to_le_bytes());
        let flags = if self.single_strand { SINGLE_STRAND } else { 0 };
        out[20..24].copy_from_slice(&flags.to_le_bytes());
        out
    }

    /// `None` when `data` is shorter than a header or sets a flag that is not
    /// known here. The magic is not checked: readers use it to tell binary
    /// from text before calling this.
    pub fn decode(data: &[u8]) -> Option<Self> {
        let header = data.get(..HEADER_LEN)?;
        let flags = u32_at(header, 20);
        if flags & !SINGLE_STRAND != 0 {
            return None;
        }
        Some(Self {
            hits: u32_at(header, 8),
            pool_len: u32_at(header, 12),
            name_len: u32_at(header, 16),
            single_strand: flags & SINGLE_STRAND != 0,
        })
    }

    /// The size of the whole file this header describes.
    pub fn file_len(&self) -> u64 {
        HEADER_LEN as u64
            + u64::from(self.name_len)
            + u64::from(self.pool_len)
            + u64::from(self.hits) * RECORD_LEN as u64
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Record {
    /// Where the sequence name starts in the pool.
    pub name_offset: u32,
    /// 1-based, inclusive.
    pub start: u32,
    pub stop: u32,
    /// `b'+'` or `b'-'` in a valid file.
    pub strand: u8,
    pub score: f64,
    pub pvalue: f64,
}

impl Record {
    #[inline]
    pub fn encode(&self) -> [u8; RECORD_LEN] {
        let mut out = [0; RECORD_LEN];
        out[..4].copy_from_slice(&self.name_offset.to_le_bytes());
        out[4..8].copy_from_slice(&self.start.to_le_bytes());
        out[8..12].copy_from_slice(&self.stop.to_le_bytes());
        out[12] = self.strand;
        out[16..24].copy_from_slice(&self.score.to_le_bytes());
        out[24..32].copy_from_slice(&self.pvalue.to_le_bytes());
        out
    }

    #[inline]
    pub fn decode(data: &[u8; RECORD_LEN]) -> Self {
        Self {
            name_offset: u32_at(data, 0),
            start: u32_at(data, 4),
            stop: u32_at(data, 8),
            strand: data[12],
            score: f64_at(data, 16),
            pvalue: f64_at(data, 24),
        }
    }
}

#[inline]
fn u32_at(data: &[u8], at: usize) -> u32 {
    let mut bytes = [0; 4];
    bytes.copy_from_slice(&data[at..at + 4]);
    u32::from_le_bytes(bytes)
}

#[inline]
fn f64_at(data: &[u8], at: usize) -> f64 {
    let mut bytes = [0; 8];
    bytes.copy_from_slice(&data[at..at + 8]);
    f64::from_le_bytes(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn header_layout_and_round_trip() {
        let header = Header {
            hits: 2,
            pool_len: 5,
            name_len: 3,
            single_strand: false,
        };
        let bytes = header.encode();
        assert_eq!(&bytes[..8], MAGIC);
        assert_eq!(bytes[8..], [2, 0, 0, 0, 5, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(Header::decode(&bytes), Some(header));
        assert_eq!(Header::decode(&bytes[..23]), None);
        assert_eq!(header.file_len(), 24 + 3 + 5 + 2 * 32);
        let single = Header {
            single_strand: true,
            ..header
        };
        assert_eq!(single.encode()[20..], [1, 0, 0, 0]);
        assert_eq!(Header::decode(&single.encode()), Some(single));
        let mut unknown = bytes;
        unknown[21] = 1;
        assert_eq!(Header::decode(&unknown), None);
    }

    #[test]
    fn record_layout_and_round_trip() {
        let record = Record {
            name_offset: 7,
            start: 2,
            stop: 9,
            strand: b'-',
            score: 1.5,
            pvalue: 0.25,
        };
        let bytes = record.encode();
        assert_eq!(
            bytes[..16],
            [7, 0, 0, 0, 2, 0, 0, 0, 9, 0, 0, 0, b'-', 0, 0, 0]
        );
        assert_eq!(bytes[16..24], 1.5f64.to_le_bytes());
        assert_eq!(bytes[24..], 0.25f64.to_le_bytes());
        assert_eq!(Record::decode(&bytes), record);
    }
}
