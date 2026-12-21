use std::sync::{Mutex, OnceLock};

#[derive(Clone, Debug, serde::Serialize)]
pub struct LyricLine {
    pub time_ms: u64,
    pub text: String,
}

#[derive(Clone, Debug, serde::Serialize)]
pub struct LyricsResult {
    pub synced: Vec<LyricLine>,
    pub plain: Option<String>,
    pub source: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrcLibRecord {
    synced_lyrics: Option<String>,
    plain_lyrics: Option<String>,
}

static LYRICS_CACHE: OnceLock<Mutex<Vec<(String, LyricsResult)>>> = OnceLock::new();

fn cache() -> &'static Mutex<Vec<(String, LyricsResult)>> {
    LYRICS_CACHE.get_or_init(|| Mutex::new(Vec::with_capacity(30)))
}

fn cache_key(title: &str, artist: &str) -> String {
    format!(
        "{}|{}",
        artist.trim().to_lowercase(),
        title.trim().to_lowercase()
    )
}

fn parse_timestamp(tag: &str) -> Option<u64> {
    let inner = tag.trim();
    let (mins_str, rest) = inner.split_once(':')?;
    let mins: u64 = mins_str.trim().parse().ok()?;
    let (secs_str, frac_str) = match rest.split_once('.') {
        Some((s, f)) => (s, f),
        None => (rest, "0"),
    };
    let secs: u64 = secs_str.trim().parse().ok()?;
    let frac_trimmed = frac_str.trim();
    let ms = match frac_trimmed.len() {
        0 => 0,
        1 => frac_trimmed.parse::<u64>().ok()? * 100,
        2 => frac_trimmed.parse::<u64>().ok()? * 10,
        _ => frac_trimmed.get(..3)?.parse::<u64>().ok()?,
    };
    Some(mins.saturating_mul(60_000) + secs.saturating_mul(1_000) + ms)
}

pub fn parse_lrc(lrc: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    for raw_line in lrc.lines() {
        let mut rest = raw_line.trim();
        let mut timestamps = Vec::new();
        while rest.starts_with('[') {
            if let Some(end) = rest.find(']') {
                let tag = &rest[1..end];
                if let Some(ms) = parse_timestamp(tag) {
                    timestamps.push(ms);
                    rest = rest[end + 1..].trim_start();
                    continue;
                }
            }
            break;
        }
        let text = rest.trim().to_string();
        if timestamps.is_empty() || text.is_empty() {
            continue;
        }
        for time_ms in timestamps {
            lines.push(LyricLine {
                time_ms,
                text: text.clone(),
            });
        }
    }
    lines.sort_by_key(|l| l.time_ms);
    lines
}

fn from_record(rec: LrcLibRecord) -> LyricsResult {
    let synced = rec
        .synced_lyrics
        .as_deref()
        .map(parse_lrc)
        .unwrap_or_default();
    let plain = rec.plain_lyrics.and_then(|p| {
        let t = p.trim().to_string();
        if t.is_empty() { None } else { Some(t) }
    });
    LyricsResult {
        synced,
        plain,
        source: "lrclib".to_string(),
    }
}

#[tauri::command]
pub async fn get_synced_lyrics(
    title: String,
    artist: String,
    duration_secs: Option<f64>,
) -> Result<LyricsResult, String> {
    let title_clean = title.trim().to_string();
    let artist_clean = artist.trim().to_string();
    if title_clean.is_empty() {
        return Ok(LyricsResult {
            synced: Vec::new(),
            plain: None,
            source: "none".to_string(),
        });
    }

    let key = cache_key(&title_clean, &artist_clean);
    if let Ok(guard) = cache().lock() {
        if let Some((_, hit)) = guard.iter().find(|(k, _)| k == &key) {
            return Ok(hit.clone());
        }
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .user_agent("NuvoraOS/1.20.30 (https://github.com/botnyro-afk/NuvoraOS)")
        .build()
        .map_err(|e| e.to_string())?;

    let mut result: Option<LyricsResult> = None;

    if !artist_clean.is_empty() {
        let mut params = vec![
            ("track_name", title_clean.clone()),
            ("artist_name", artist_clean.clone()),
        ];
        if let Some(dur) = duration_secs {
            if dur > 5.0 && dur.is_finite() {
                params.push(("duration", (dur.round() as u64).to_string()));
            }
        }
        if let Ok(resp) = client
            .get("https://lrclib.net/api/get")
            .query(&params)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(rec) = resp.json::<LrcLibRecord>().await {
                    let parsed = from_record(rec);
                    if !parsed.synced.is_empty() || parsed.plain.is_some() {
                        result = Some(parsed);
                    }
                }
            }
        }
    }

    if result.is_none() {
        let q = if artist_clean.is_empty() {
            title_clean.clone()
        } else {
            format!("{artist_clean} {title_clean}")
        };
        if let Ok(resp) = client
            .get("https://lrclib.net/api/search")
            .query(&[("q", q)])
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(list) = resp.json::<Vec<LrcLibRecord>>().await {
                    let best = list
                        .into_iter()
                        .map(from_record)
                        .find(|r| !r.synced.is_empty() || r.plain.is_some());
                    if let Some(found) = best {
                        result = Some(found);
                    }
                }
            }
        }
    }

    let final_res = result.unwrap_or_else(|| LyricsResult {
        synced: Vec::new(),
        plain: None,
        source: "none".to_string(),
    });

    if let Ok(mut guard) = cache().lock() {
        guard.retain(|(k, _)| k != &key);
        if guard.len() >= 30 {
            guard.remove(0);
        }
        guard.push((key, final_res.clone()));
    }

    Ok(final_res)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_standard_and_multi_timestamp_lrc() {
        let sample = "\
[ti:Test Song]
[00:12.50] First line
[00:05.123] Intro line
[00:20.00][01:05.25] Chorus line
[00:25.00]
";
        let lines = parse_lrc(sample);
        assert_eq!(lines.len(), 4);
        assert_eq!(lines[0].time_ms, 5123);
        assert_eq!(lines[0].text, "Intro line");
        assert_eq!(lines[1].time_ms, 12500);
        assert_eq!(lines[1].text, "First line");
        assert_eq!(lines[2].time_ms, 20000);
        assert_eq!(lines[2].text, "Chorus line");
        assert_eq!(lines[3].time_ms, 65250);
        assert_eq!(lines[3].text, "Chorus line");
    }

    #[test]
    fn refuses_malformed_utf8_timestamps() {
        assert_eq!(parse_timestamp("00:12.1ğ"), None);
        assert_eq!(parse_timestamp("00:12.şş"), None);
        assert_eq!(parse_timestamp("01:02.345"), Some(62_345));
    }
}
