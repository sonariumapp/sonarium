pub async fn bind_first_available_port(
    host: &str,
    port_start: u16,
    port_end: u16,
) -> Result<tokio::net::TcpListener, String> {
    let mut last_error = String::new();
    for port in port_start..=port_end {
        match tokio::net::TcpListener::bind(format!("{host}:{port}")).await {
            Ok(listener) => return Ok(listener),
            Err(err) => {
                log::debug!("Port {port} unavailable: {err}");
                last_error = format!("{err}");
            }
        }
    }
    Err(format!(
        "No available port in range {port_start}-{port_end}: {last_error}"
    ))
}

pub fn local_lan_ip() -> Option<std::net::IpAddr> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    // RFC 5737 TEST-NET-1: triggers a routing table lookup without contacting any real host so we can get the local IP
    socket.connect("192.0.2.1:80").ok()?;
    socket.local_addr().ok().map(|addr| addr.ip())
}

/// Cleartext HTTP is only allowed for the local stream proxy and loopback
/// development. Android's network-security-config covers the WebView/Java
/// stack, not raw reqwest sockets, so the Rust layer enforces it too.
pub fn is_allowed_cleartext_host(host: Option<&str>) -> bool {
    matches!(host, Some("127.0.0.1") | Some("localhost") | Some("::1"))
}

pub fn is_private_target(host: &str) -> bool {
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    match host.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(ip)) => {
            ip.is_loopback() || ip.is_private() || ip.is_link_local() || ip.is_unspecified()
        }
        Ok(std::net::IpAddr::V6(ip)) => {
            ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_unique_local()
                || ip.is_unicast_link_local()
        }
        Err(_) => false,
    }
}

fn validate_redirect_target(url: &reqwest::Url) -> Result<(), String> {
    match url.scheme() {
        "http" | "https" => {}
        scheme => return Err(format!("blocked redirect scheme: {scheme}")),
    }
    if url.host_str().is_some_and(is_private_target) {
        return Err("blocked redirect to private network target".to_string());
    }
    crate::offline::check_url(url)?;
    if url.scheme() == "http" && !is_allowed_cleartext_host(url.host_str()) {
        return Err("blocked cleartext redirect outside loopback".to_string());
    }
    if crate::adblock::is_blocked_host(url) {
        return Err("blocked redirect by built-in adblocker".to_string());
    }
    Ok(())
}

pub fn http_client_builder() -> reqwest::ClientBuilder {
    // The rustls aws-lc-rs provider with prefer-post-quantum offers
    // X25519MLKEM768 first, then classic X25519/P-256/P-384. Android's
    // WebView negotiates the same hybrid group on current Chromium.
    static TLS_CONFIG: std::sync::OnceLock<rustls::ClientConfig> = std::sync::OnceLock::new();
    let tls = TLS_CONFIG
        .get_or_init(|| {
            let mut root_store = rustls::RootCertStore::empty();
            root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
            let mut cfg = rustls::ClientConfig::builder_with_provider(std::sync::Arc::new(
                rustls::crypto::aws_lc_rs::default_provider(),
            ))
            .with_safe_default_protocol_versions()
            .expect("valid TLS protocol versions")
            .with_root_certificates(root_store)
            .with_no_client_auth();
            cfg.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
            cfg
        })
        .clone();
    reqwest::Client::builder()
        .tls_backend_preconfigured(tls)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 10 {
                return attempt.error(std::io::Error::new(
                    std::io::ErrorKind::Other,
                    "too many redirects",
                ));
            }
            match validate_redirect_target(attempt.url()) {
                Ok(()) => attempt.follow(),
                Err(message) => attempt.error(std::io::Error::new(
                    std::io::ErrorKind::Other,
                    message,
                )),
            }
        }))
}
