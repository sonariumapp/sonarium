use ed25519_dalek::{Signature, VerifyingKey};

fn decode_hex_exact<const N: usize>(input: &str, label: &str) -> Result<[u8; N], String> {
    let trimmed = input.trim();
    if trimmed.len() != N * 2 {
        return Err(format!(
            "{label} must be {} hex characters ({} bytes)",
            N * 2,
            N
        ));
    }
    let mut out = [0u8; N];
    let bytes = trimmed.as_bytes();
    for (index, pair) in bytes.chunks_exact(2).enumerate() {
        let hi = (pair[0] as char)
            .to_digit(16)
            .ok_or_else(|| "hex input contains a non-hex character".to_string())?;
        let lo = (pair[1] as char)
            .to_digit(16)
            .ok_or_else(|| "hex input contains a non-hex character".to_string())?;
        out[index] = (hi * 16 + lo) as u8;
    }
    Ok(out)
}

/// Verify an ed25519 signature over the raw registry bytes.
///
/// The app pins the public key, so this only needs to answer "did the registry
/// owner sign these exact bytes". A bad signature returns `false`; malformed
/// input returns an error so the caller can tell a broken response apart from
/// a tampered one.
#[tauri::command]
#[specta::specta]
pub fn verify_registry_signature(
    payload: String,
    signature: String,
    public_key: String,
) -> Result<bool, String> {
    let key_bytes = decode_hex_exact::<32>(&public_key, "registry public key")?;
    let verifying_key = VerifyingKey::from_bytes(&key_bytes)
        .map_err(|_| "registry public key is not a valid ed25519 key".to_string())?;

    let signature_bytes = decode_hex_exact::<64>(&signature, "registry signature")?;
    let signature = Signature::from_bytes(&signature_bytes);

    // verify_strict also rejects small-order/weak keys and non-canonical
    // signature encodings, not just signatures with the wrong message/key.
    Ok(verifying_key
        .verify_strict(payload.as_bytes(), &signature)
        .is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    const SEED: [u8; 32] = [7u8; 32];

    fn sign(payload: &str) -> (String, String) {
        let signing_key = SigningKey::from_bytes(&SEED);
        let verifying_key = signing_key.verifying_key();
        let signature = signing_key.sign(payload.as_bytes());
        (
            hex(signature.to_bytes().as_slice()),
            hex(verifying_key.to_bytes().as_slice()),
        )
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn accepts_a_valid_signature() {
        let payload = r#"{"version":1,"plugins":[]}"#;
        let (signature, public_key) = sign(payload);
        assert!(verify_registry_signature(
            payload.to_string(),
            signature,
            public_key
        )
        .unwrap());
    }

    #[test]
    fn rejects_tampered_payload() {
        let payload = r#"{"version":1,"plugins":[]}"#;
        let (signature, public_key) = sign(payload);
        assert!(!verify_registry_signature(
            r#"{"version":1,"plugins":[{"id":"evil"}]}"#.to_string(),
            signature,
            public_key
        )
        .unwrap());
    }

    #[test]
    fn rejects_a_wrong_key() {
        let payload = r#"{"version":1}"#;
        let (signature, _) = sign(payload);
        let other = SigningKey::from_bytes(&[9u8; 32]).verifying_key();
        assert!(!verify_registry_signature(
            payload.to_string(),
            signature,
            hex(other.to_bytes().as_slice())
        )
        .unwrap());
    }

    #[test]
    fn rejects_malformed_input() {
        assert!(verify_registry_signature(
            "{}".to_string(),
            "zz".to_string(),
            "00".repeat(32)
        )
        .is_err());
        assert!(verify_registry_signature(
            "{}".to_string(),
            "00".repeat(64),
            "00".repeat(31)
        )
        .is_err());
        // Oversized inputs are rejected before allocating/decoding them.
        assert!(verify_registry_signature(
            "{}".to_string(),
            "00".repeat(65),
            "00".repeat(32)
        )
        .is_err());
        assert!(verify_registry_signature(
            "{}".to_string(),
            "00".repeat(64),
            "00".repeat(33)
        )
        .is_err());
    }

    #[test]
    fn rejects_weak_public_keys() {
        let payload = r#"{"version":1,"plugins":[]}"#;
        let (signature, _) = sign(payload);
        // The identity point is a low-order (weak) ed25519 public key.
        let mut identity = [0u8; 32];
        identity[0] = 1;
        assert!(!verify_registry_signature(
            payload.to_string(),
            signature,
            hex(&identity)
        )
        .unwrap());
    }
}
