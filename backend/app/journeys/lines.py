"""Names and colours of TfL lines, from TfL's digital colour standard:
https://blog.tfl.gov.uk/2022/12/22/digital-colour-standard/
"""

LINE_COLOURS = {
    "bakerloo": "#B26300",
    "central": "#DC241F",
    "circle": "#FFC80A",
    "district": "#007D32",
    "hammersmith & city": "#F589A6",
    "jubilee": "#838D93",
    "metropolitan": "#9B0058",
    "northern": "#000000",
    "piccadilly": "#0019A8",
    "victoria": "#039BE5",
    "waterloo & city": "#76D0BD",
    "liberty": "#61686B",
    "lioness": "#FFA600",
    "mildmay": "#006FE6",
    "suffragette": "#18A95D",
    "weaver": "#9B0058",
    "windrush": "#DC241F",
    "elizabeth": "#60399E",
    "dlr": "#00AFAD",
}
OTHER_COLOUR = "#61686B"

# TfL mode id to the mode of the card contract and the label without a line.
MODES = {
    "walking": ("walking", "Walk"),
    "tube": ("tube", "Underground"),
    "dlr": ("dlr", "DLR"),
    "overground": ("overground", "Overground"),
    "elizabeth-line": ("elizabeth-line", "Elizabeth line"),
    "bus": ("bus", "Bus"),
    "replacement-bus": ("bus", "Replacement bus"),
    "national-rail": ("other", "Train"),
    "tram": ("other", "Tram"),
    "river-bus": ("other", "River bus"),
    "cable-car": ("other", "Cable car"),
}


def describe(tfl_mode: str | None, line: str | None) -> tuple[str, str, str]:
    """`(mode, label, colour)` of one leg."""
    mode, fallback = MODES.get(tfl_mode or "", ("other", "Other"))
    name = " ".join((line or "").split())
    key = name.lower().replace(" and ", " & ").removesuffix(" line")
    if mode in ("walking", "dlr", "elizabeth-line") or not name:
        label = fallback
    elif mode in ("tube", "overground"):
        label = f"{name.removesuffix(' line')} line"
    elif mode == "bus":
        label = f"Bus {name}"
    else:
        label = name
    if mode in ("dlr", "elizabeth-line"):
        key = mode.removesuffix("-line")
    known = mode in ("tube", "overground", "dlr", "elizabeth-line")
    return mode, label, LINE_COLOURS.get(key, OTHER_COLOUR) if known else OTHER_COLOUR
