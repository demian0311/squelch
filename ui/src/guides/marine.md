# Marine

Boats, harbours and the Coast Guard on VHF between 156 and 162 MHz. Channel 16 is where every boat listens. Ships also send their position as data, and the Ships tab draws them on a map.

## What you will hear

- Channel 16: calling and distress. A boat calls another here, then they move to a working channel. The Coast Guard answers here. "Pan-pan" is urgency, "Mayday" is distress.
- Channel 13: ships talking to each other about passing, at low power; ships over 20 m keep a watch on it.
- Channels 68, 69, 71, 72 and 78A: recreational boats talking among themselves. 9: recreational calling.
- Channel 22A: Coast Guard safety broadcasts, announced on 16 first. 12 and 14: port operations and vessel traffic.
- Near the coast or a lake, weekends are busy; inland, silence.

## How this radio reads it

Narrow FM. Most channels are simplex, one frequency, so both sides come through. Channels 24–28 are duplex: the boat transmits on 157 MHz and the coast station answers on 161 MHz, two frequencies 4.6 MHz apart; the Channels panel shows the pair as two halves and the dongle hears one side at a time. Channel 70 is DSC (Digital Selective Calling): data, not voice.

![A duplex channel is two frequencies](diagram/marine-duplex)

## Ships on the map {ships}

AIS (Automatic Identification System) is a short data message a ship sends by itself: who it is, where it is, its speed and its course. In US waters most commercial vessels of 65 feet or more must send it, and so must vessels certificated for more than 150 passengers. Many smaller boats do not, so an empty spot on the map is not always empty water.

The radio hears the ships directly, with no internet. It listens on two channels, 161.975 and 162.025 MHz. Far from the coast or a big river there is nothing to hear.

- A moving ship sends its position every 2 to 10 seconds. A ship at anchor sends it every 3 minutes.
- Its name, kind and size come in another message, [every 6 minutes](https://gpsd.gitlab.io/gpsd/AIVDM.html). Until then the list says "no name yet", with the country if the ship's number tells it.

## Reading the map {ships}

![Each kind of ship, as the map draws it from above and the list from the side](diagram/ship-marks)

- The bow points where the ship is heading. Close in, a ship is drawn at its true size. Farther out it is drawn larger, so you can see what it is.
- A plain white ship has not sent its kind yet. A passenger ship under 100 m is drawn as a ferry.
- Every ship of a kind has the same drawing. A cargo ship shows containers even if it carries sand.
- The line ahead of a ship ends where it will be in 10 minutes, or in 2 minutes when you are zoomed in close.
- The dashed rings are 5, 10 and 20 miles from your own ship. Point at a ring to read its distance.
- Once you mark your ship, others within 5 miles are listed first, and their names on the map say how far off they are.
- A ship on its way past yours says how near it will pass and when, if both keep their speed and course.
- On other screens, a notice under the top bar names a ship that passes within the next 10 minutes. On another band Squelch hears no ships, so it counts down only the passes it had already found.
- The compass above the zoom buttons turns the map so your own ship points straight up. The direction shows at the top, such as "SE 113°". Wind or current can push a ship a little sideways, and then the line ahead of it leans. Click the compass again for north up. It shows only when Squelch knows your ship.
- Click a ship, on the map or in the list, for its callsign, size, destination and status. A dotted line runs to the port it is going to, when its crew typed one Squelch knows.

## Which ship is yours {ships}

If you are aboard, your own ship is the loudest one. When a ship has been heard for 2 minutes and is much louder than every other, the list says "You may be on" and its name, and the map draws it in yellow. Distances are then measured from it. It is only a guess.

- "My ship" ends the question. The ship stays yours, first in the list, until it is no longer heard or you quit Squelch. To undo it, click the ship and then "Not my ship".
- If the guess is wrong or there is none, click your ship in the list or on the map, and then "My ship".
- "Not my ship" moves the guess to another ship.
- "I'm on land" stops the guess for 6 hours. "I'm on a ship" starts it again.

## Ships without a network {ships}

- Ships appear with no network at all.
- "Save ports" in the map's corner downloads many US, Caribbean and Bermuda cruise ports, with their piers and roads. Do it before you leave. Settings has the same download.
- Other harbours are fetched once, when you look at them, and kept.
- With neither, the map shows a rough coastline and says so.
- Earlier lists the ships heard in the last 14 days.

## Band plan

| MHz | What |
|---|---|
| 156.800 | Ch 16 · distress, calling, safety |
| 156.450 | Ch 9 · recreational calling |
| 156.650 | Ch 13 · bridge to bridge, 1 W |
| 156.300 | Ch 6 · intership safety |
| 157.100 | Ch 22A · Coast Guard liaison and broadcasts |
| 156.525 | Ch 70 · DSC data, no voice |
| 157.2–157.4 / 161.8–162.0 | Ch 24–28 · duplex, public coast stations |
| 161.975 | AIS 1 · ship positions, data |
| 162.025 | AIS 2 · ship positions, data |

## Rules

- [FCC Part 80](https://www.law.cornell.edu/cfr/text/47/part-80). Listening needs nothing.
- A recreational boat in US waters needs no station licence for its VHF radio. Boats on international voyages, and commercial vessels, do.
- [33 CFR 164.46](https://www.law.cornell.edu/cfr/text/33/164.46) says which vessels must send AIS in US waters.
- Marine radios are for boats: using a marine handheld on land is not allowed.
- 156.800 MHz is the international distress frequency; a false distress call is a federal crime.

## Try first

[Tune 156.8](tune:156.8), channel 16, and leave it: every call starts here.
