//! The optional MinHash prefilter (spec section 6).

pub const SLOTS: usize = 128;

fn splitmix64(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^ (x >> 31)
}

pub struct Sketch {
    slots: [u64; SLOTS],
    genes: u64,
}

impl Sketch {
    pub fn new(genes: impl Iterator<Item = u32>) -> Self {
        let seeds: [u64; SLOTS] =
            std::array::from_fn(|s| splitmix64((s as u64).wrapping_add(0xA5A5_A5A5_A5A5_A5A5)));
        let mut slots = [u64::MAX; SLOTS];
        let mut count = 0;
        for g in genes {
            count += 1;
            for (slot, seed) in slots.iter_mut().zip(&seeds) {
                *slot = (*slot).min(splitmix64(u64::from(g) ^ seed));
            }
        }
        Sketch {
            slots,
            genes: count,
        }
    }

    /// The spec's estimate of the number of shared genes.
    pub fn estimate(&self, other: &Sketch) -> u64 {
        let matches = self
            .slots
            .iter()
            .zip(&other.slots)
            .filter(|(a, b)| a == b)
            .count();
        (matches as f64 * (self.genes + other.genes) as f64 / SLOTS as f64) as u64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splitmix_reference_value() {
        // First output of the published SplitMix64 generator seeded with 0.
        assert_eq!(splitmix64(0), 0xE220_A839_7B1D_CDAF);
    }

    #[test]
    fn identical_and_disjoint_sets() {
        let a = Sketch::new(0..500);
        let b = Sketch::new(1000..1500);
        assert_eq!(a.estimate(&Sketch::new(0..500)), 1000);
        assert!(a.estimate(&b) < 30);
    }
}
