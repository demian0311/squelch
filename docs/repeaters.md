# The repeater list

Once **Where you are** is set in Settings, Squelch downloads the list from [Hearham](https://hearham.com/repeaters), a free community list, and refreshes it weekly. You need no account. Your location is not sent. If a repeater is missing or wrong there, you can [correct it](https://hearham.com/contribute).

Hearham has few repeaters in some places. The rest of this page adds your own list from RepeaterBook. Where both name a repeater, yours is used.

Your own list is one file, `repeaters.toml`:

- macOS: `~/Library/Application Support/squelch/repeaters.toml`
- Linux: `~/.config/squelch/repeaters.toml`

Squelch does not come with RepeaterBook's list. The data belongs to [RepeaterBook](https://www.repeaterbook.com/), whose [terms](https://www.repeaterbook.com/wiki/doku.php?id=data_use) do not let others pass it on. You can export your own, free, with an account there. Please do not publish your export or the file made from it.

## Make the file

1. Sign in at [RepeaterBook](https://www.repeaterbook.com/).
2. Search for the repeaters in your state on one band, for example 2 meters.
3. On the results page, choose **Export**, then **CHIRP**. A CSV file downloads. ([RepeaterBook's page about it](https://repeaterbook.com/wiki/doku.php?id=chirp))
4. Do the same for the other bands you want, for example 70 cm.
5. Give the CSV files and the text under "Prompt" below to an AI assistant that can write files, or copy its answer into a file yourself.
6. Save the result as `repeaters.toml` in the folder above. Squelch reads it within a few seconds, with no restart.
7. In Squelch, open Settings and enter **Where you are**. Open the 2 m band. The Repeaters tab now lists the repeaters near you.

The CSV has no positions, so each repeater is placed at the centre of its town. Distances can be off by several miles.

## Prompt

```text
Convert the attached RepeaterBook CHIRP CSV files into one TOML file named repeaters.toml.

Write one [[repeater]] table for each row, with these fields:
- call: the callsign, or "" if the row has none.
- city: the town the row names, without the state.
- mhz: the frequency the repeater transmits on (its output), in MHz, as a number.
- shift: "+" or "-" from the Duplex column, "s" if the row gives a separate transmit frequency, "" if there is none.
- tone: the CTCSS tone a user must send, such as "123.0". For DCS write "D" and the code, such as "D023". Write "" if there is none.
- lat, lon: the centre of that town in that state, in decimal degrees, as numbers. West is negative.
- modes: a list of the digital modes the row names, from "DMR", "P25", "NXDN", "D-STAR", "Fusion", "M17". Write [] for plain FM.
- id: unique in the file: state, callsign and frequency joined with "-", such as "CO-W0ABC-146.940".

Read the column names from the first line of each file. Do not guess a column that is not there.
If you are not sure where a town is, leave that repeater out and list it for me at the end.
Do not invent repeaters. Tell me how many rows each file had and how many tables you wrote.
```

## Format

```toml
[[repeater]]
call = "W0ABC"
city = "Denver"
mhz = 146.94
shift = "-"
tone = "103.5"
lat = 39.74
lon = -104.99
modes = []
id = "CO-W0ABC-146.940"
```

`tone` and `modes` may be left out. A repeater with `"DMR"` in `modes` opens in the DMR decoder.

## From a Google Earth export

If you have RepeaterBook's Google Earth (KML) files, a source checkout converts them, positions included: `cargo run -p radio --release --example repeaters -- "Colorado All.kml" "Colorado DMR.kml"`. It replaces `repeaters.toml`.
