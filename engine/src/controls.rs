use wasm_bindgen::prelude::*;

#[wasm_bindgen]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Effect {
    #[default]
    Live,
    Stretch,
    Glide,
    Break,
    Burst,
}

#[derive(Default)]
pub struct Controls {
    held: u8,
    latched: Effect,
    burst_until: Option<f64>,
    started: Option<f64>,
    pub compare: bool,
    pub auto_clean_ms: u32,
}

impl Controls {
    pub fn effect(&self) -> Effect {
        for effect in [Effect::Break, Effect::Glide, Effect::Stretch] {
            if self.held & (1 << effect as u8) != 0 {
                return effect;
            }
        }
        if self.burst_until.is_some() {
            Effect::Burst
        } else {
            self.latched
        }
    }

    fn changed(&mut self, now: f64) {
        if self.effect() == Effect::Live {
            self.started = None;
        } else {
            self.started.get_or_insert(now);
        }
    }

    pub fn hold(&mut self, effect: Effect, down: bool, now: f64) {
        if matches!(effect, Effect::Live | Effect::Burst) {
            return;
        }
        let bit = 1 << effect as u8;
        if down {
            self.held |= bit;
            self.latched = Effect::Live;
            self.burst_until = None;
        } else {
            self.held &= !bit;
        }
        self.changed(now);
    }

    pub fn toggle(&mut self, effect: Effect, now: f64) {
        if matches!(effect, Effect::Live | Effect::Burst) {
            return;
        }
        self.held = 0;
        self.burst_until = None;
        self.latched = if self.latched == effect {
            Effect::Live
        } else {
            effect
        };
        self.changed(now);
    }

    pub fn burst(&mut self, now: f64, duration: u32) {
        if self.held == 0 {
            self.latched = Effect::Live;
            self.burst_until = Some(now + duration.clamp(100, 2000) as f64);
            self.changed(now);
        }
    }

    pub fn release(&mut self, now: f64) {
        self.held = 0;
        self.compare = false;
        self.changed(now);
    }

    pub fn clear(&mut self) {
        *self = Self {
            auto_clean_ms: self.auto_clean_ms,
            ..Self::default()
        };
    }

    // The caller replaces the decoder only when the recovery timer expires.
    pub fn advance(&mut self, now: f64) -> bool {
        if self.burst_until.is_some_and(|end| now >= end) {
            self.burst_until = None;
            self.changed(now);
        }
        self.auto_clean_ms > 0
            && self
                .started
                .is_some_and(|start| now - start >= self.auto_clean_ms as f64)
    }
}
