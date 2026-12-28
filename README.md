# Squelch

A receiver for RTL-SDR dongles, for macOS and Linux. Plug in a $30 USB radio, pick a band, and Squelch shows you what is on the air: aircraft on a map, the repeaters near you and who is talking on them, the space station's next pass, FT8 stations across the continent, and the plain old FM station with its song title.

On Linux it is made for [Omarchy](https://omarchy.org) on Hyprland and follows its theme. On a Mac it builds and runs from source in a few minutes ([Install](#install)).

![FT8 on 20 m: every station heard in the last five minutes, its grid square, and an arc to the listener](docs/img/ft8.webp)

*Live, from Colorado on a random wire: FT8 on 20 m, 27 stations in five minutes, from California to Quebec.*

## What it does

### See the radio, then listen

- **Spectrum and waterfall** of about 1.9 MHz around where you are tuned. Signals that stand above the noise get a card. Click one to hear it.
- **Every common mode**: wide FM, narrow FM, AM, USB and LSB.
- **Ready-made bands** for broadcast FM and AM, shortwave, aircraft, NOAA weather, marine, CB, walkie-talkies, railroad, public safety, the ham bands and the space station. Each has a short guide (the book icon) that explains what you will hear and how to read it.
- **Band plans** drawn above the waterfall on the 10 m, 6 m, 2 m and 70 cm ham bands. Click a block to tune into it.
- **Follows your Omarchy theme** on Linux, and recolours when you change it. Elsewhere it has a light and a dark look of its own and goes with your computer, or the one you pick in Settings.

![FM radio on a Mac: live stations in the waterfall beside every licensed station near you](docs/img/fm.webp)

*On a Mac with a real dongle near Denver: KKSE talk radio tuned, KAXV beside it, and every station the FCC lists in reach.*

### FM and AM radio

- **Station names and songs** (RDS): station name, RadioText, and title and artist where the station sends them.
- **Every licensed station near you**, from the FCC's lists, with what it plays and where it is. AM stations are named by the one in reach, or the clear-channel giant you hear at night.
- **HD Radio**: plays the digital channels of FM stations, and shows their traffic and weather pictures, through [nrsc5](https://github.com/theori-io/nrsc5), built in.

### Airplanes

![Airplanes: the map with trails and the plane's card, with the channel it probably talks to](docs/img/airplanes.webp)

- **A live map of aircraft overhead** from their own broadcasts (ADS-B on 1090 MHz): each plane drawn as its kind in its airline's colours, with height, speed, heading, trails, and a photo, type and airline looked up by the plane's address.
- **Aircraft messages** (ACARS): the short text messages airliners send, decoded and matched to the plane that sent them, with positions read out where the message carries one.
- **Who the plane is talking to**: a labelled guess at the tower, approach or en-route centre, from the nearest airport and the plane's height. One click to listen. "Hear the airport" follows whichever of its channels is busy.
- **A flight log** kept across runs: every plane heard, by day, with its track.

### Ships

![Ships: Port Canaveral with each ship drawn at its berth, and the card of the cruise ship Harmony of the Seas](docs/img/ships.webp)

- **Ships near you** from their own broadcasts (AIS, near 162 MHz): a harbour map with each ship drawn as its kind, from cruise ships to tugs, and its name, size, speed and destination.
- **What each ship is**: open one for its photo, type, owner and age, looked up in [Wikidata](https://www.wikidata.org/). A US ship that has not sent its name yet shows the one on its FCC licence.
- **Works at sea**: click "Save ports" on the map before the trip, and the map and the US ship names need no network.

### Repeaters and ham radio

![The Repeaters screen: every repeater in reach, who is on the air now, and a map](docs/img/repeaters.webp)

- **The repeaters near you**, on a map and in a list ordered by distance. The ones on the air light up. Click one to listen. The list comes from [Hearham](https://hearham.com/repeaters), with no account. You can [add your own RepeaterBook export](docs/repeaters.md).
- **DMR**: plays digital DMR repeaters as well as FM ones, with both time slots and talkgroups shown.
- **FT8** on 80, 40, 20, 10 and 6 m: the weak-signal mode that fills the bottom of every ham band. Squelch decodes each 15-second slot and maps every station that gives its grid square, with an arc back to you. Each message is read out: who is calling whom, the signal report in dB, and "done, best regards". Click a station for its card: distance, direction, everything it said, and for US stations the name and city on their FCC licence, with links to QRZ and the FCC record.
- **CW (Morse)**: tune a CW signal on the HF bands and its text scrolls under the frequency, with the sender's speed and tone. Machine-sent Morse reads best.
- **Shortwave and HF** from 0.5 to 14.4 MHz, by direct sampling, on dongles that support it. You need a long wire for an antenna: 5–10 m of it, more is better.

### The space station

![Space station passes: the next two days, how well each will be heard, and the map](docs/img/iss.webp)

- **Every pass for the next two days**, computed offline from your location, coloured by how high it climbs and so how well you will hear it.
- **Book a recording** from a pass card. Squelch tunes the station's voice channel for the pass, keeps the computer awake through it, and on Linux can wake it from sleep to do it.

### Public safety and local radio

- **EMS**: follows P25 trunked radio, the digital system most US public safety agencies use. It finds a control channel by itself, then plays each unencrypted call on its talkgroup. You can hold a talkgroup or skip one. Needs [mbelib](https://github.com/szechyjs/mbelib).
- **Plain FM dispatch** on the 150 and 450 MHz public-safety bands, found by listening for voice-like carriers.
- **Weather balloons**: decodes the radiosondes weather services launch twice a day (Graw DFM-06/09/17 and Vaisala RS41), with position and height.
- **Ham stations on a map** (APRS, 144.39 MHz): cars, walkers, balloons and weather stations that send where they are, and what they say.
- **Gas, water and power meters near you** (SCM and SCM+ at 915 MHz): the number and reading each one broadcasts. Name your own, hide the rest.
- **Channel boards** for CB, walkie-talkies (FRS and GMRS), MURS, marine and NOAA weather: every channel as a tile, lit while it is busy, with a history of what was on the air.

![Walkie-talkies: every FRS and GMRS channel as a tile](docs/img/walkie.webp)

### Keep, plan and play back

- **Record** what you hear to small Opus files with one button, and play them back from the Recordings screen.
- **Bookmarks** with notes, grouped like the band list.
- **Plans**: remind you, tune, or record at set times, once or every week. The computer stays awake through a plan; on Linux Squelch can also wake it from sleep.

## Install

### On macOS

Squelch runs on Apple silicon Macs (M1 and later), macOS 12 or newer.

1. Download `Squelch-<version>-arm64.dmg` from the [latest release](https://github.com/demian0311/squelch/releases/latest).
2. Open it and drag **Squelch** onto **Applications**.
3. Open Squelch from Applications. macOS says *Apple could not verify "Squelch.app" is free of malware*. That is because Squelch is not signed with a paid Apple developer ID, not because anything was found. Click **Done**.
4. Open **System Settings → Privacy & Security**, scroll down to **Security**, and click **Open Anyway** beside the line about Squelch. Click **Open Anyway** again and enter your password.

Squelch then opens normally from now on. Each new version you download asks once more. Recording works out of the box; no Homebrew needed.

#### Or build it from source

Install [Homebrew](https://brew.sh) if you don't have it, then paste this in Terminal:

```sh
brew install libusb opus fftw rust pnpm
git clone https://github.com/demian0311/squelch.git && cd squelch
./run.sh
```

The first build takes a few minutes. After that, `./run.sh` starts Squelch, and rebuilds it only when the source has changed. To update, run `git pull`, then `./run.sh`.

### On Linux (Omarchy or any Arch)

The newest version with a Linux download is 0.2.0. It does not have the newer screens described here, such as Ships.

Paste this in a terminal:

```sh
sudo pacman -S --needed rtl-sdr fuse2
mkdir -p ~/.local/bin ~/.local/share/applications
curl -fL -o ~/.local/bin/squelch https://github.com/demian0311/squelch/releases/download/v0.2.0/Squelch-x86_64.AppImage
chmod +x ~/.local/bin/squelch
printf '[Desktop Entry]\nName=Squelch\nExec=%s\nType=Application\nCategories=AudioVideo;\n' ~/.local/bin/squelch > ~/.local/share/applications/squelch.desktop
```

Plug in the dongle, then start Squelch from the app launcher (Super + Space) or run `squelch`.

`rtl-sdr` lets your user open the dongle. `fuse2` lets the AppImage (a single-file Linux app) run.

### Then, on either

Open Settings (the gear, or `s`) and enter **Where you are**: a ZIP code, a state, or a latitude and longitude. The maps, the repeaters, the nearby stations and the space station passes all start from it.

`./run.sh sim` (from a source checkout) starts a simulated receiver, so you can try Squelch with no dongle.

### Optional extras

| For | macOS | Linux |
|---|---|---|
| Recording | included in the download, or `brew install opus` from source | `sudo pacman -S opus` |
| EMS voice and DMR voice | build [mbelib](https://github.com/szechyjs/mbelib), put `libmbe.dylib` in `~/.local/lib` | `sudo pacman -S mbelib` |
| Waking the computer for a plan | not yet | run `squelch --setup-wake` once; it asks for your password |

Squelch starts without any of them; only the feature that needs one is missing.

## Use the radio from another computer

Leave the dongle in one computer and listen from any browser in the house. On the computer with the dongle, run:

```bash
squelch serve        # from a source checkout: ./run.sh serve
```

It prints an address and a six-digit pairing code. Open the address on the other computer and type the code once. Everybody who is connected hears the same station, and the last one to tune wins.

- The desktop app can use that radio too. Open **Settings → Radio**: radios on your network are listed by name, others go in by address. Type the six digits once. With no dongle plugged in, the app opens on that list.
- `squelch serve --at-boot` starts it with the computer. `--not-at-boot` undoes that.
- `squelch serve --status` says what it is doing and shows the code.
- `squelch serve --code 123456` sets a code of your choice; browsers already paired stay paired. `--new-code` picks a random one and makes every browser type it again.
- Two minutes after the last listener leaves, the radio turns off and the computer cools down. It comes back when somebody opens the page, or one minute before a planned recording. `--keep-on` keeps it on.
- The connection is plain HTTP. Use it at home or over a private network such as [Tailscale](https://tailscale.com). Never open the port to the internet.

## Hardware

Any RTL2832U dongle with an R820T or R820T2 tuner covers 24–1766 MHz. Squelch is developed on a Nooelec NESDR SMArt v5, which also reaches 0.5–14.4 MHz by direct sampling. 14.4–24 MHz is out of reach of these dongles.

- An indoor whip is enough for FM, aircraft, weather and the local repeaters. HF and FT8 need a long wire.
- Only one program can use the dongle at a time, so close gqrx or SDR++ first.
- If the dongle is missing when Squelch starts, Squelch keeps looking for it and picks it up when you plug it in.
- macOS needs no driver setup. On Linux, if the kernel's DVB-T TV driver claims the dongle first, blacklist it, then unplug the dongle and plug it back in:

  ```sh
  echo 'blacklist dvb_usb_rtl28xxu' | sudo tee /etc/modprobe.d/blacklist-rtlsdr.conf
  ```

## Your files

Everything you would want to edit, keep or share is plain text in one folder: `~/Library/Application Support/squelch/` on macOS, `~/.config/squelch/` on Linux. Edits show up within a few seconds, with no restart, and Squelch keeps your comments when it saves.

- `bands.toml`: the band list. Written from the defaults on first start. After that, Squelch only adds bands that newer versions bring, and your edits and deletions are kept. [docs/bands.md](docs/bands.md) describes every field, so you or an AI agent can add your own bands and local repeaters.
- `settings.toml`: your location, the waterfall, the crystal correction.
- `schedule.toml`: your plans.
- `repeaters.toml`: your own repeater list, from the RepeaterBook files you add in Settings. It wins over Hearham's list. [docs/repeaters.md](docs/repeaters.md) has the steps.

Recordings go to `~/Music/squelch/`.

## Build from source on Linux

On Arch:

```sh
sudo pacman -S rtl-sdr fftw webkit2gtk-4.1 rust pnpm
git clone https://github.com/demian0311/squelch.git && cd squelch
./run.sh
```

On macOS, building from source is the install above.

## Development

```sh
cargo test -p radio --release   # engine tests
pnpm test                       # UI tests
pnpm check                      # type check
```

Squelch is a Tauri 2 shell around a Rust engine (`crates/radio/`: the dongle, the DSP and every decoder) with a Svelte 5 page (`ui/`). `crates/radio/examples/` has command-line tools that work without the UI: they probe a station, scan for weather balloons, HD Radio or P25 sites, follow aircraft, and decode recordings.

FT8 decoding uses [ft8_lib](https://github.com/kgoba/ft8_lib) by Kārlis Goba (MIT), compiled into the engine.

## Issues and roadmap

Work is tracked in GitHub issues, on the [Squelch board](https://github.com/users/demian0311/projects/1/views/1): Triage, Your turn, Ready for agent, In progress, Awaiting release, Done.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).

The harbour maps in `data/harbours.json` are made from [OpenStreetMap](https://www.openstreetmap.org/copyright) data, © OpenStreetMap contributors, under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).
