fn main() {
    println!("cargo:rustc-link-lib=rtlsdr");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        // Homebrew's librtlsdr: /opt/homebrew on Apple silicon, /usr/local on Intel
        for dir in ["/opt/homebrew/lib", "/usr/local/lib"] {
            println!("cargo:rustc-link-search=native={dir}");
        }
    }
    // ft8_lib (MIT, kgoba/ft8_lib at 9fec6ca) plus Squelch's slot entry point
    let dir = std::path::Path::new("ft8_lib");
    let mut b = cc::Build::new();
    b.include(dir).define("HAVE_STPCPY", None).opt_level(3).warnings(false);
    for sub in ["ft8", "fft"] {
        for f in std::fs::read_dir(dir.join(sub)).unwrap() {
            let p = f.unwrap().path();
            if p.extension().is_some_and(|e| e == "c") {
                b.file(&p);
            }
        }
    }
    b.file(dir.join("common/monitor.c")).file(dir.join("squelch_ft8.c"));
    b.compile("ft8");
    println!("cargo:rerun-if-changed=ft8_lib");
    let m = std::path::Path::new("ggmorse");
    cc::Build::new()
        .cpp(true)
        .std("c++17")
        .include(m.join("include"))
        .include(m.join("src"))
        .opt_level(3)
        .warnings(false)
        .file(m.join("src/ggmorse.cpp"))
        .file(m.join("src/resampler.cpp"))
        .file(m.join("squelch_morse.cpp"))
        .compile("ggmorse");
    println!("cargo:rerun-if-changed=ggmorse");
}
