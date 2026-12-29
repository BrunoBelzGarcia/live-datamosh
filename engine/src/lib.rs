use wasm_bindgen::prelude::*;
mod avc;
use avc::Sequence;

const MAX_PENDING: u32 = 6;
const REFRESH_US: f64 = 5_000_000.0;
const FRAME_US: f64 = 33_333.0;

#[wasm_bindgen]
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Effect {
    Live,
    Hold,
    Smear,
    Freeze,
}

// A batch shares a payload unless the decoder needs distinct slice numbers.
#[wasm_bindgen]
pub struct Batch {
    pub count: u32,
    pub timestamp: f64,
    pub interval: f64,
    held: Option<Vec<u8>>,
    sequence: Option<Sequence>,
    delta: Vec<u8>,
}

#[wasm_bindgen]
impl Batch {
    pub fn take_held(&mut self) -> Option<Vec<u8>> {
        if self.sequence.is_none() {
            self.held.take()
        } else {
            None
        }
    }

    pub fn numbered(&self, index: u32) -> Option<Vec<u8>> {
        self.sequence?
            .rewrite(self.held.as_deref().unwrap_or(&self.delta), index)
    }
}

#[wasm_bindgen]
pub struct Engine {
    effect: Effect,
    sequence: Option<Sequence>,
    altered: bool,
    held: Option<Vec<u8>>,
    needs_key: bool,
    key_pending: bool,
    releasing: bool,
    last_key: f64,
    last_input: f64,
    discard_through: f64,
    next_output: f64,
}

impl Default for Engine {
    fn default() -> Self {
        Self {
            effect: Effect::Live,
            sequence: None,
            altered: false,
            held: None,
            needs_key: true,
            key_pending: false,
            releasing: false,
            last_key: 0.0,
            last_input: -1.0,
            discard_through: -1.0,
            next_output: 0.0,
        }
    }
}

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn effect(&self) -> Effect {
        self.effect
    }

    pub fn toggle(&mut self, effect: Effect) {
        self.releasing = self.effect == Effect::Freeze && !self.needs_key;
        self.effect = if self.effect == effect {
            Effect::Live
        } else {
            effect
        };
        self.held = None;
    }

    pub fn reset(&mut self) {
        self.effect = Effect::Live;
        self.sequence = None;
        self.altered = false;
        self.held = None;
        self.needs_key = true;
        self.key_pending = false;
        self.releasing = false;
        // An earlier encode can finish after a decoder was replaced.
        self.discard_through = self.last_input;
    }

    pub fn request_key(&mut self, timestamp: f64) -> bool {
        self.last_input = timestamp;
        let refresh = self.effect == Effect::Live
            && !self.releasing
            && timestamp - self.last_key >= REFRESH_US;
        let request = !self.key_pending && (self.needs_key || refresh);
        self.key_pending |= request;
        request
    }

    pub fn process(
        &mut self,
        timestamp: f64,
        key: bool,
        bytes: &[u8],
        queued: u32,
    ) -> Option<Batch> {
        if timestamp <= self.discard_through || bytes.is_empty() {
            return None;
        }
        if key {
            self.key_pending = false;
        }
        if self.needs_key && !key {
            self.key_pending = false;
            return None;
        }
        if !self.needs_key
            && (self.effect == Effect::Freeze
                || (key && (self.effect != Effect::Live || self.releasing)))
        {
            return None;
        }
        if queued >= MAX_PENDING {
            self.reset();
            return None;
        }
        if key {
            self.last_key = timestamp;
            self.needs_key = false;
            self.sequence = Sequence::from_key(bytes);
            self.altered = false;
        }
        if self.releasing {
            self.last_key = timestamp;
            self.releasing = false;
            self.altered = true;
        }
        let mut held = None;
        let repeats = match (key, self.effect) {
            (false, Effect::Hold) => {
                let saved = self.held.get_or_insert_with(|| bytes.to_vec());
                held = Some(saved.clone());
                2
            }
            (false, Effect::Smear) => 3,
            _ => 1,
        };
        let count = repeats.min(MAX_PENDING - queued);
        self.altered |= self.effect != Effect::Live;
        let sequence = self.sequence.filter(|_| self.altered && !key);
        let delta = if sequence.is_some() && held.is_none() {
            bytes.to_vec()
        } else {
            Vec::new()
        };
        if let Some(numbers) = &mut self.sequence {
            if !key {
                numbers.advance(count);
            }
        }
        let interval = (FRAME_US / count as f64).floor();
        let start = self.next_output.max(timestamp);
        self.next_output = start + interval * count as f64;
        Some(Batch {
            count,
            timestamp: start,
            interval,
            held,
            sequence,
            delta,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn started() -> Engine {
        let mut engine = Engine::new();
        assert!(engine.request_key(0.0));
        assert!(!engine.request_key(1.0));
        assert_eq!(engine.process(0.0, true, &[1], 0).unwrap().count, 1);
        engine
    }

    #[test]
    fn delta_before_key_is_discarded_and_retried() {
        let mut engine = Engine::new();
        assert!(engine.request_key(0.0));
        assert!(engine.process(0.0, false, &[3], 0).is_none());
        assert!(engine.request_key(1.0));
    }

    #[test]
    fn hold_replays_only_the_first_delta_until_switched() {
        let mut engine = started();
        engine.toggle(Effect::Hold);
        assert!(engine.process(2.0, true, &[2], 0).is_none());
        for byte in [3, 4] {
            let mut batch = engine.process(3.0, false, &[byte], 0).unwrap();
            assert_eq!(batch.count, 2);
            assert_eq!(batch.take_held(), Some(vec![3]));
        }
        engine.toggle(Effect::Smear);
        assert!(engine.process(5.0, false, &[5], 0).unwrap().held.is_none());
        engine.toggle(Effect::Hold);
        assert_eq!(
            engine.process(6.0, false, &[6], 0).unwrap().held,
            Some(vec![6])
        );
    }

    #[test]
    fn smear_repeats_with_unique_times_and_respects_capacity() {
        let mut engine = started();
        engine.toggle(Effect::Smear);
        let a = engine.process(10.0, false, &[2], 0).unwrap();
        let b = engine.process(20.0, false, &[3], 4).unwrap();
        assert_eq!((a.count, b.count), (3, 2));
        assert!(a.interval > 0.0 && b.timestamp > a.timestamp + 2.0 * a.interval);
        assert!(engine.process(30.0, false, &[3], 6).is_none());
        assert!(engine.request_key(40.0));
    }

    #[test]
    fn freeze_drops_chunks_and_releases_into_the_old_picture() {
        let mut engine = started();
        engine.toggle(Effect::Freeze);
        assert!(!engine.request_key(REFRESH_US));
        for key in [true, false] {
            assert!(engine.process(REFRESH_US, key, &[4], 0).is_none());
        }
        engine.toggle(Effect::Freeze);
        assert_eq!(engine.effect(), Effect::Live);
        assert!(!engine.request_key(REFRESH_US + 1.0));
        assert_eq!(
            engine
                .process(REFRESH_US + 1.0, false, &[5], 0)
                .unwrap()
                .count,
            1
        );
    }

    #[test]
    fn reset_clears_hold_and_rejects_in_flight_frames() {
        let mut engine = started();
        engine.toggle(Effect::Hold);
        engine.request_key(10.0);
        engine.process(5.0, false, &[2], 0);
        engine.reset();
        assert!(engine.held.is_none());
        assert_eq!(engine.effect(), Effect::Live);
        assert!(engine.request_key(20.0));
        assert!(engine.process(10.0, true, &[3], 0).is_none());
        assert!(engine.process(20.0, true, &[4], 0).is_some());
        assert!(engine.request_key(REFRESH_US + 20.0));
    }
}
