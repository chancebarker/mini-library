// Mini book blank, sized for the printable cover wraps
// Wrap: back 28 mm | spine 11 mm | front 28 mm, 43 mm tall.
// Change the three wrap numbers to match the template and the block follows.
// Lies flat on its back cover for printing; no supports needed.

wrap_cover  = 28;    // cover panel width in the template (mm)
wrap_spine  = 11;    // spine panel width in the template (mm)
wrap_height = 43;    // book height in the template (mm)

fit     = 0.2;   // block is this much smaller than the paper, so edges don't overhang
board   = 0.8;   // cover board thickness
spine_w = 1.0;   // spine wall thickness
inset   = 0.5;   // pages sit back from the boards by this much
groove_w = 0.6;  // page line width (keep >= 1.5x nozzle so it prints)
groove_d = 0.8;  // page line depth
pitch    = 1.2;  // page line spacing

T = wrap_spine - fit;    // thickness
D = wrap_cover - 0.3;    // depth (spine to fore-edge)
H = wrap_height - fit;   // height

pw = T - 2 * board;   // page block width
n  = floor((pw - 1.2 - groove_w) / pitch) + 1;// lines that fit
x0 = board + (pw - ((n - 1) * pitch + groove_w)) / 2; // centered

difference() {
    union() {
        cube([board, D, H]);                                  // back board
        translate([T - board, 0, 0]) cube([board, D, H]);     // front board
        cube([T, spine_w, H]);                                // spine
        translate([board, spine_w, inset])
            cube([T - 2 * board, D - inset - spine_w, H - 2 * inset]);  // page block
    }
    // page lines on the fore-edge, top and bottom
    for (x = [for (i = [0 : n - 1]) x0 + i * pitch]) {
        translate([x, D - inset - groove_d, inset])
            cube([groove_w, groove_d + inset + 0.01, H - 2 * inset]);
        translate([x, spine_w + 0.6, H - inset - groove_d])
            cube([groove_w, D - inset - spine_w - 0.6, groove_d + inset + 0.01]);
        translate([x, spine_w + 0.6, -0.01])
            cube([groove_w, D - inset - spine_w - 0.6, inset + groove_d + 0.01]);
    }
}
