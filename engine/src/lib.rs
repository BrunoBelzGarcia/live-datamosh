use wasm_bindgen::prelude::*;
mod avc;
mod controls;
use avc::Sequence;
use controls::Controls;
pub use controls::Effect;

const MAX_PENDING: u32 = 6;
const REFRESH_US: f64 = 5_000_000.0;
const FRAME_US: f64 = 33_333.0;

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
    controls: Controls,
    stretch: u32,
    sequence: Option<Sequence>,
    altered: bool,
    last_delta: Option<Vec<u8>>,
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
            controls: Controls::default(),
            stretch: 4,
            sequence: None,
            altered: false,
            last_delta: None,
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
        self.controls.effect()
    }

    pub fn configure(&mut self, stretch: u32, auto_clean_ms: u32) {
        self.stretch = stretch.clamp(2, MAX_PENDING);
        self.controls.auto_clean_ms = auto_clean_ms;
    }

    pub fn hold(&mut self, effect: Effect, down: bool, now: f64) {
        self.change(|controls| controls.hold(effect, down, now));
    }

    pub fn toggle(&mut self, effect: Effect, now: f64) {
        self.change(|controls| controls.toggle(effect, now));
    }

    pub fn burst(&mut self, now: f64, duration_ms: u32) {
        self.change(|controls| controls.burst(now, duration_ms));
    }

    pub fn release(&mut self, now: f64) {
        self.change(|controls| controls.release(now));
    }

    pub fn compare(&mut self, active: bool) {
        self.controls.compare = active;
    }

    pub fn comparing(&self) -> bool {
        self.controls.compare
    }

    pub fn advance(&mut self, now: f64) -> bool {
        if self.controls.advance(now) {
            self.reset();
            return true;
        }
        false
    }

    pub fn can_capture(&self, queued: u32) -> bool {
        queued < MAX_PENDING || self.effect() == Effect::Break
    }

    pub fn reset(&mut self) {
        self.controls.clear();
        self.sequence = None;
        self.altered = false;
        self.last_delta = None;
        self.needs_key = true;
        self.key_pending = false;
        self.releasing = false;
        // An earlier encode can finish after a decoder was replaced.
        self.discard_through = self.last_input;
    }

    pub fn request_key(&mut self, timestamp: f64) -> bool {
        self.last_input = timestamp;
        let refresh = self.effect() == Effect::Live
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
        let effect = self.effect();
        if !self.needs_key
            && (effect == Effect::Break || (key && (effect != Effect::Live || self.releasing)))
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
            self.last_delta = None;
        }
        if self.releasing {
            self.last_key = timestamp;
            self.releasing = false;
            self.altered = true;
        }
        let held = if !key && effect == Effect::Glide && self.last_delta.is_some() {
            self.last_delta.clone()
        } else {
            if !key {
                self.last_delta = Some(bytes.to_vec());
            }
            None
        };
        let repeats = if !key && matches!(effect, Effect::Stretch | Effect::Burst) {
            self.stretch
        } else {
            1
        };
        let count = repeats.min(MAX_PENDING - queued);
        self.altered |= effect != Effect::Live;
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

impl Engine {
    fn change(&mut self, apply: impl FnOnce(&mut Controls)) {
        let was_break = self.effect() == Effect::Break;
        apply(&mut self.controls);
        if was_break && self.effect() != Effect::Break && !self.needs_key {
            self.releasing = true;
        }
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
    fn glide_reuses_last_delta_even_across_a_break() {
        let mut engine = started();
        engine.process(1.0, false, &[2], 0);
        engine.hold(Effect::Glide, true, 0.0);
        assert!(engine.process(2.0, true, &[3], 0).is_none());
        for byte in [4, 5] {
            let mut batch = engine.process(3.0, false, &[byte], 0).unwrap();
            assert_eq!(batch.count, 1);
            assert_eq!(batch.take_held(), Some(vec![2]));
        }
        engine.hold(Effect::Break, true, 5.0);
        assert!(engine.process(4.0, false, &[6], 0).is_none());
        engine.hold(Effect::Break, false, 10.0);
        assert_eq!(
            engine.process(5.0, false, &[7], 0).unwrap().held,
            Some(vec![2])
        );
        engine.hold(Effect::Glide, false, 15.0);
        assert!(engine.process(6.0, false, &[8], 0).unwrap().held.is_none());
        assert_eq!(engine.last_delta, Some(vec![8]));
    }

    #[test]
    fn stretch_counts_only_deltas_and_respects_queue_capacity() {
        let mut engine = Engine::new();
        engine.hold(Effect::Stretch, true, 0.0);
        assert!(engine.request_key(0.0));
        assert_eq!(engine.process(0.0, true, &[1], 0).unwrap().count, 1);
        let a = engine.process(10.0, false, &[2], 0).unwrap();
        let b = engine.process(20.0, false, &[3], 4).unwrap();
        assert_eq!((a.count, b.count), (4, 2));
        assert!(a.interval > 0.0 && b.timestamp > a.timestamp + 3.0 * a.interval);
        engine.configure(99, 0);
        assert_eq!(
            engine.process(30.0, false, &[4], 0).unwrap().count,
            MAX_PENDING
        );
        assert!(!engine.can_capture(MAX_PENDING));
        assert!(engine.process(40.0, false, &[5], MAX_PENDING).is_none());
        assert!(engine.request_key(50.0));
    }

    #[test]
    fn break_withholds_frames_and_releases_into_the_old_picture() {
        let mut engine = started();
        engine.toggle(Effect::Break, 0.0);
        assert!(!engine.request_key(REFRESH_US));
        for key in [true, false] {
            assert!(engine.process(REFRESH_US, key, &[4], 0).is_none());
        }
        engine.toggle(Effect::Break, 10.0);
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
    fn clean_cancels_held_controls_and_stale_encoder_output() {
        let mut engine = started();
        engine.hold(Effect::Glide, true, 0.0);
        engine.compare(true);
        engine.request_key(10.0);
        engine.process(5.0, false, &[2], 0);
        engine.reset();
        engine.hold(Effect::Glide, false, 2.0);
        assert!(engine.last_delta.is_none());
        assert!(!engine.comparing());
        assert_eq!(engine.effect(), Effect::Live);
        assert!(engine.request_key(20.0));
        assert!(engine.process(10.0, true, &[3], 0).is_none());
        assert!(engine.process(20.0, true, &[4], 0).is_some());
        assert!(engine.request_key(REFRESH_US + 20.0));
    }

    #[test]
    fn overlap_uses_priority_and_release_clears_only_held_inputs() {
        let mut engine = started();
        engine.hold(Effect::Stretch, true, 10.0);
        engine.hold(Effect::Glide, true, 20.0);
        engine.hold(Effect::Break, true, 30.0);
        assert_eq!(engine.effect(), Effect::Break);
        engine.hold(Effect::Glide, false, 40.0);
        engine.hold(Effect::Break, false, 50.0);
        assert_eq!(engine.effect(), Effect::Stretch);
        engine.release(60.0);
        assert_eq!(engine.effect(), Effect::Live);
        engine.toggle(Effect::Glide, 70.0);
        engine.release(80.0);
        assert_eq!(engine.effect(), Effect::Glide);
        engine.toggle(Effect::Break, 90.0);
        assert_eq!(engine.effect(), Effect::Break);
    }

    #[test]
    fn burst_expires_and_manual_input_interrupts_it() {
        let mut engine = started();
        engine.configure(3, 0);
        engine.burst(10.0, 400);
        assert_eq!(engine.process(1.0, false, &[2], 0).unwrap().count, 3);
        assert!(!engine.advance(409.0));
        assert_eq!(engine.effect(), Effect::Burst);
        assert!(!engine.advance(410.0));
        assert_eq!(engine.effect(), Effect::Live);
        engine.burst(500.0, 400);
        engine.hold(Effect::Glide, true, 520.0);
        engine.hold(Effect::Glide, false, 530.0);
        assert_eq!(engine.effect(), Effect::Live);
    }

    #[test]
    fn auto_clean_counts_continuous_effect_time_and_requests_key() {
        let mut engine = started();
        engine.toggle(Effect::Stretch, 0.0);
        assert!(!engine.advance(10_000.0));
        engine.configure(4, 1_000);
        engine.toggle(Effect::Stretch, 10_000.0);
        engine.toggle(Effect::Glide, 11_000.0);
        engine.toggle(Effect::Break, 11_500.0);
        assert!(!engine.advance(11_999.0));
        assert!(engine.advance(12_000.0));
        assert_eq!(engine.effect(), Effect::Live);
        assert!(engine.request_key(20_000.0));
        assert!(!engine.advance(14_000.0));
    }
}
