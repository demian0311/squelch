# The repeater list

Once **Where you are** is set in Settings, Squelch downloads the list from [Hearham](https://hearham.com/repeaters), a free community list, and refreshes it weekly. You need no account. Your location is not sent. If a repeater is missing or wrong there, you can [correct it](https://hearham.com/contribute).

Hearham has few repeaters in some places. You can add your own list from RepeaterBook. Where both name a repeater, yours is used.

## Add a RepeaterBook file

You need a free [RepeaterBook](https://www.repeaterbook.com/) account.

1. Sign in at [RepeaterBook](https://www.repeaterbook.com/).
2. Search for the repeaters near you, or in your state.
3. On the results page, choose **Export**, then **KML (Google Earth)**. A `.kml` file downloads. ([RepeaterBook's list of exports](https://www.repeaterbook.com/wiki/doku.php?id=exports))
4. In Squelch, open **Settings → Location → RepeaterBook file** and click **Add file**. Choose the file.
5. Open the 2 m band. The Repeaters tab now shows them.

Add as many files as you want. A newer file updates the repeaters it names and removes those it marks off the air. If a file has "DMR" in its name, as RepeaterBook's DMR list does, its repeaters open in the DMR decoder.

RepeaterBook's [terms](https://www.repeaterbook.com/wiki/doku.php?id=data_use) do not let others pass the data on, so Squelch does not come with it. Please do not publish your export or the file made from it.

## The file

Squelch keeps your list in `repeaters.toml`. You can edit it by hand; it is read again within a few seconds.

- macOS: `~/Library/Application Support/squelch/repeaters.toml`
- Linux: `~/.config/squelch/repeaters.toml`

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

## Large files

In a browser, through `squelch serve`, a file over 8 MB is refused. Add it in the app on the radio's computer, or convert it from a source checkout: `cargo run -p radio --release --example repeaters -- "doc.kml"`. The converter replaces `repeaters.toml`.
