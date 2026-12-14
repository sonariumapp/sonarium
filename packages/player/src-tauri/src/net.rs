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
    let Some(host) = host else {
        return false;
    };
    let host = host.trim().trim_end_matches('.');
    let bare = host
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(host);
    bare.eq_ignore_ascii_case("localhost")
        || matches!(bare, "127.0.0.1" | "::1")
}

fn is_private_ipv4(ip: std::net::Ipv4Addr) -> bool {
    let octets = ip.octets();
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_multicast()
        || ip.is_broadcast()
        // Documentation ranges (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24).
        || (octets[0] == 192 && octets[1] == 0 && octets[2] == 2)
        || (octets[0] == 198 && octets[1] == 51 && octets[2] == 100)
        || (octets[0] == 203 && octets[1] == 0 && octets[2] == 113)
        // Carrier-grade NAT (100.64.0.0/10).
        || (octets[0] == 100 && (octets[1] & 0xc0) == 64)
        // Benchmarking (198.18.0.0/15).
        || (octets[0] == 198 && (octets[1] == 18 || octets[1] == 19))
        // IETF protocol assignments (192.0.0.0/24).
        || (octets[0] == 192 && octets[1] == 0 && octets[2] == 0)
}

fn is_private_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(ip) => is_private_ipv4(ip),
        std::net::IpAddr::V6(ip) => {
            ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_unique_local()
                || ip.is_unicast_link_local()
                || ip.is_multicast()
                || ip
                    .to_ipv4_mapped()
                    .is_some_and(is_private_ipv4)
                // IPv6 documentation prefix 2001:db8::/32.
                || (ip.segments()[0] == 0x2001 && ip.segments()[1] == 0x0db8)
        }
    }
}

pub fn is_private_target(host: &str) -> bool {
    let host = host.trim().trim_end_matches('.');
    let bare = host
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(host);
    if bare.eq_ignore_ascii_case("localhost") {
        return true;
    }
    match bare.parse::<std::net::IpAddr>() {
        Ok(ip) => is_private_ip(ip),
        Err(_) => false,
    }
}

/// Validate an outbound URL before a native request is made. Loopback is
/// optionally allowed for the local stream proxy and MPD artwork; private LAN
/// ranges, link-local addresses, cleartext remote hosts and non-http schemes
/// are always rejected.
pub fn validate_http_url(url: &reqwest::Url, allow_loopback: bool) -> Result<(), String> {
    match url.scheme() {
        "http" | "https" => {}
        scheme => return Err(format!("Blocked URL scheme: {scheme}")),
    }
    let Some(host) = url.host_str() else {
        return Err("URL is missing a host".to_string());
    };
    if url.scheme() == "http" && !is_allowed_cleartext_host(Some(host)) {
        return Err(format!(
            "Blocked cleartext HTTP outside loopback: {host}"
        ));
    }
    if is_private_target(host)
        && !(allow_loopback && crate::offline::is_loopback_host(Some(host)))
    {
        return Err("Blocked private network target".to_string());
    }
    Ok(())
}

struct FilteredDnsResolver;

impl reqwest::dns::Resolve for FilteredDnsResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let addrs: Vec<std::net::SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await
                .map_err(|err| -> Box<dyn std::error::Error + Send + Sync> { Box::new(err) })?
                .collect();
            if addrs.is_empty() {
                return Err("DNS lookup returned no addresses".into());
            }
            let is_localhost = host
                .trim_end_matches('.')
                .eq_ignore_ascii_case("localhost");
            if is_localhost {
                if addrs.iter().all(|addr| addr.ip().is_loopback()) {
                    return Ok(Box::new(addrs.into_iter()) as reqwest::dns::Addrs);
                }
                return Err("blocked DNS resolution to a non-loopback address".into());
            }
            if addrs.iter().any(|addr| is_private_ip(addr.ip())) {
                return Err("blocked DNS resolution to a private network target".into());
            }
            Ok(Box::new(addrs.into_iter()) as reqwest::dns::Addrs)
        })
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
        .dns_resolver(FilteredDnsResolver)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_cleartext_only_for_normalized_loopback_hosts() {
        assert!(is_allowed_cleartext_host(Some("127.0.0.1")));
        assert!(is_allowed_cleartext_host(Some("localhost")));
        assert!(is_allowed_cleartext_host(Some("LOCALHOST.")));
        assert!(is_allowed_cleartext_host(Some("::1")));
        assert!(is_allowed_cleartext_host(Some("[::1]")));
        assert!(!is_allowed_cleartext_host(Some("example.com")));
        assert!(!is_allowed_cleartext_host(Some("localhost.example")));
    }

    #[test]
    fn blocks_private_targets_including_ipv6_and_mapped_forms() {
        for host in [
            "localhost",
            "localhost.",
            "LOCALHOST",
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.1.1",
            "100.64.0.1",
            "198.18.0.1",
            "0.0.0.0",
            "224.0.0.1",
            "255.255.255.255",
            "::1",
            "[::1]",
            "::",
            "fc00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:192.168.1.1",
        ] {
            assert!(is_private_target(host), "{host} should be blocked");
        }
        assert!(!is_private_target("8.8.8.8"));
        assert!(!is_private_target("example.com"));
    }

    #[test]
    fn validates_outbound_http_urls() {
        let url = |value: &str| reqwest::Url::parse(value).unwrap();

        assert!(validate_http_url(&url("https://example.com/x"), true).is_ok());
        assert!(validate_http_url(&url("http://127.0.0.1:9100/local/a.mp3"), true).is_ok());
        assert!(validate_http_url(&url("http://localhost:6600/status"), true).is_ok());
        assert!(validate_http_url(&url("http://[::1]:9100/local/a.mp3"), true).is_ok());

        assert!(validate_http_url(&url("http://example.com/x"), true).is_err());
        assert!(validate_http_url(&url("https://192.168.1.1/x"), true).is_err());
        assert!(validate_http_url(&url("https://[::1]/x"), false).is_err());
        assert!(validate_http_url(&url("https://[::1]/x"), true).is_ok());
        assert!(validate_http_url(&url("file:///etc/passwd"), true).is_err());
    }
}
