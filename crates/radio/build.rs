fn main() {
    println!("cargo:rustc-link-lib=rtlsdr");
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
}
