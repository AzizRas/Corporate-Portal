//! MP3/WAV -> 16 kHz mono f32. ffmpeg kerak emas.
use std::io::Cursor;
use symphonia::core::{audio::SampleBuffer, codecs::DecoderOptions, errors::Error, formats::FormatOptions, io::MediaSourceStream, meta::MetadataOptions, probe::Hint};

const RATE: u32 = 16_000;

/// Yozuv xotirada ochiladi: kompyuter diskiga hech narsa yozilmaydi.
pub fn decode(bytes: Vec<u8>) -> Result<Vec<f32>, String> {
    let bad = |e: &dyn std::fmt::Display| format!("audio o‘qilmadi: {e}");
    let src = MediaSourceStream::new(Box::new(Cursor::new(bytes)), Default::default());
    let mut fmt = symphonia::default::get_probe().format(&Hint::new(), src, &FormatOptions::default(), &MetadataOptions::default()).map_err(|e| bad(&e))?.format;
    let track = fmt.default_track().ok_or("audioda ovoz yo‘q")?;
    let (id, mut rate) = (track.id, track.codec_params.sample_rate.unwrap_or(RATE));
    let mut dec = symphonia::default::get_codecs().make(&track.codec_params, &DecoderOptions::default()).map_err(|e| bad(&e))?;
    let mut mono = vec![];
    loop {
        let p = match fmt.next_packet() {
            Ok(p) => p,
            Err(Error::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(bad(&e)),
        };
        if p.track_id() != id { continue }
        match dec.decode(&p) {
            Ok(b) => {
                let spec = *b.spec();
                rate = spec.rate;
                let ch = spec.channels.count().max(1);
                let mut s = SampleBuffer::<f32>::new(b.capacity() as u64, spec);
                s.copy_interleaved_ref(b);
                mono.extend(s.samples().chunks(ch).map(|c| c.iter().sum::<f32>() / ch as f32));
            }
            Err(Error::DecodeError(_)) => continue, // buzuq kadr: qolgani o'qiladi
            Err(e) => return Err(bad(&e)),
        }
    }
    if mono.is_empty() { return Err("audioda ovoz yo‘q".into()); }
    Ok(resample(&mono, rate))
}

/// Oynali sinc; ATS yozuvi 8 kHz, model 16 kHz kutadi.
fn resample(x: &[f32], from: u32) -> Vec<f32> {
    if from == RATE { return x.to_vec(); }
    use std::f64::consts::PI;
    let step = from as f64 / RATE as f64;
    let cut = (1.0 / step).min(1.0);
    let half = (16.0 / cut).ceil();
    (0..(x.len() as f64 / step) as usize).map(|i| {
        let c = i as f64 * step;
        let (a, b) = (((c - half).ceil().max(0.0)) as usize, ((c + half).floor() as usize).min(x.len() - 1));
        let mut s = 0.0;
        for (k, v) in x.iter().enumerate().take(b + 1).skip(a) {
            let d = c - k as f64;
            let sinc = if d.abs() < 1e-9 { cut } else { (PI * d * cut).sin() / (PI * d) };
            s += *v as f64 * sinc * (0.5 + 0.5 * (PI * d / half).cos());
        }
        s as f32
    }).collect()
}
