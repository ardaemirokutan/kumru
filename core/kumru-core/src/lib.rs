//! Kumru e-posta motoru. Node sunucusunun (src/) birebir yerine geçer: aynı docs/API.md sözleşmesi (HTTP + SSE), aynı web/ dosyaları.
//! Kitaplık her yerde aynıdır; masaüstünde ince bir ikili, iOS/Android'de yerel kabuk bu kitaplığı loopback'te başlatır.
#![forbid(unsafe_code)]
pub mod accounts;
pub mod ai;
pub mod app;
pub mod authcheck;
pub mod avatar;
pub mod backend;
pub mod budget;
pub mod classify;
pub mod db;
pub mod demo;
pub mod extras;
pub mod html;
pub mod http;
pub mod ics;
pub mod mail;
pub mod mask;
pub mod mime;
pub mod netguard;
pub mod oauth;
pub mod otp;
pub mod outbox;
pub mod push;
pub mod routes;
pub mod search;
pub mod secret;
pub mod server;
pub mod settings;
pub mod storage;
pub mod store;
pub mod unsubscribe;
pub mod util;
