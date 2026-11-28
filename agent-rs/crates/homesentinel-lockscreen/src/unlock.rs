//! Local one-time unlock code. Only a salted PBKDF2-SHA256 record is stored,
//! never the code itself. The record is deleted after a successful unlock.

use homesentinel_common::paths;
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use sha2::Sha256;
use std::{fs, io, path::PathBuf};

const ITERATIONS: u32 = 600_000;
const SALT_LEN: usize = 16;
const KEY_LEN: usize = 32;

pub fn record_file() -> PathBuf {
    paths::base_dir().join("config").join("unlock-code.hash")
}

/// Stores a new record for `code` as "<salt-hex>:<hash-hex>".
pub fn write_record(code: &str) -> io::Result<()> {
    let mut salt = [0u8; SALT_LEN];
    rand::thread_rng().fill_bytes(&mut salt);

    let mut key = [0u8; KEY_LEN];
    pbkdf2_hmac::<Sha256>(code.as_bytes(), &salt, ITERATIONS, &mut key);

    let path = record_file();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, format!("{}:{}\n", to_hex(&salt), to_hex(&key)))
}

/// Returns true only if `code` matches the stored record.
/// A missing or malformed record never matches.
pub fn verify(code: &str) -> bool {
    let Ok(text) = fs::read_to_string(record_file()) else {
        return false;
    };
    let Some((salt_hex, key_hex)) = text.trim().split_once(':') else {
        return false;
    };
    let (Some(salt), Some(expected)) = (from_hex(salt_hex), from_hex(key_hex)) else {
        return false;
    };
    if salt.is_empty() || expected.is_empty() {
        return false;
    }

    let mut actual = vec![0u8; expected.len()];
    pbkdf2_hmac::<Sha256>(code.as_bytes(), &salt, ITERATIONS, &mut actual);
    constant_time_eq(&actual, &expected)
}

/// Deletes the record so the code can only be used once.
pub fn consume_record() {
    let _ = fs::remove_file(record_file());
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn from_hex(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 || !s.is_ascii() {
        return None;
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok())
        .collect()
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}
