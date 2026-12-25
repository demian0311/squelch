fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        // Homebrew: /opt/homebrew on Apple silicon, /usr/local on Intel
        for dir in ["/opt/homebrew/lib", "/usr/local/lib"] {
            println!("cargo:rustc-link-search=native={dir}");
        }
        dongle();
    } else {
        println!("cargo:rustc-link-lib=rtlsdr");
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
    hd_radio();
}

/// librtlsdr with one change that keeps a dongle dropping off USB from crashing the app (see librtlsdr/README.squelch).
fn dongle() {
    let dir = std::path::Path::new("librtlsdr");
    let mut b = cc::Build::new();
    b.include(dir.join("include")).include("/opt/homebrew/include/libusb-1.0").include("/usr/local/include/libusb-1.0").opt_level(3).warnings(false);
    for f in ["librtlsdr", "tuner_e4k", "tuner_fc0012", "tuner_fc0013", "tuner_fc2580", "tuner_r82xx"] {
        b.file(dir.join("src").join(format!("{f}.c")));
    }
    b.compile("rtlsdr_squelch");
    println!("cargo:rerun-if-changed=librtlsdr");
    println!("cargo:rustc-link-lib=usb-1.0");
}

/// nrsc5 and its patched faad2 (see nrsc5/README.squelch), linked in so HD Radio needs no separate install.
fn hd_radio() {
    let mac = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos");
    let brew: &[&str] = if mac { &["/opt/homebrew/include", "/usr/local/include"] } else { &[] };
    let faad = std::path::Path::new("faad2");
    let mut b = cc::Build::new();
    b.include(faad.join("include")).include(faad.join("libfaad")).opt_level(2).warnings(false);
    for d in ["HAVE_INTTYPES_H", "HAVE_MEMCPY", "HAVE_STRING_H", "HAVE_STRINGS_H", "HAVE_SYS_STAT_H", "HAVE_SYS_TYPES_H", "HAVE_LRINTF"] {
        b.define(d, "1");
    }
    b.define("PACKAGE_VERSION", "\"2.11.2\"").define("APPLY_DRC", None).define("HDC_SUPPORT", None);
    for f in std::fs::read_dir(faad.join("libfaad")).unwrap() {
        let p = f.unwrap().path();
        if p.extension().is_some_and(|e| e == "c") {
            b.file(&p);
        }
    }
    b.compile("faad_hdc");
    println!("cargo:rerun-if-changed=faad2");

    // nrsc5's config.h, as its CMake writes it for these compilers
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap());
    std::fs::write(out.join("config.h"), "#pragma once\n#define USE_FAAD2\n#define HAVE_STRNDUP\n#define HAVE_CMPLXF\n#define LIBRARY_DEBUG_LEVEL 5\n").unwrap();
    let n = std::path::Path::new("nrsc5");
    let mut b = cc::Build::new();
    b.include(&out).include(n.join("include")).include(faad.join("include")).std("gnu11").opt_level(3).warnings(false);
    for d in brew {
        b.include(d);
    }
    b.define("_GNU_SOURCE", None).define("HAVE_FAAD2", None).define("GIT_COMMIT_HASH", "\"c88a859\"");
    for f in ["acquire", "decode", "frame", "here_images", "input", "nrsc5", "output", "pids", "rtltcp", "sync", "firdecim_cf32", "conv_dec", "rs_init", "rs_decode", "unicode", "strndup"] {
        b.file(n.join("src").join(format!("{f}.c")));
    }
    b.compile("nrsc5");
    println!("cargo:rerun-if-changed=nrsc5");
    println!("cargo:rustc-link-lib=fftw3f");
}
