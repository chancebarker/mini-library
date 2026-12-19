// Mini Library arched bookcase
// Holds twelve mini books (two shelves of six) plus one more lying flat in the arched nook.
// Modelled lying on its back, ready to print: back panel on the plate, no supports needed.
// Works in OpenSCAD and MakerWorld's Parametric Model Maker. All sizes in mm.

/* [Books] */
book_t    = 11;   // mini book thickness with its paper cover
book_d    = 28;   // mini book depth (spine to front edge)
book_h    = 43;   // mini book height
per_shelf = 6;    // books per shelf
shelves   = 2;    // number of book shelves under the arch

/* [Room to spare] */
side_room  = 6;   // extra width per shelf so books can lean
head_room  = 4;   // space above a standing book
depth_room = 3;   // space behind a book

/* [Build] */
wall   = 2.4;     // side walls and arch
board  = 2.4;     // shelf boards
back   = 1.6;     // back panel
nook   = 22;      // straight part of the arched nook before the arch starts
foot_w = 7;       // width of each foot
kick   = 5;       // height of the gap between the feet

$fn = 144;

in_w    = per_shelf * book_t + side_room;
open_h  = book_h + head_room;
W       = in_w + 2 * wall;
d_open  = book_d + depth_room;
nook_z0 = kick + board + shelves * (open_h + board);
zc      = nook_z0 + nook;   // centre of the arch

module outline2d() {
    difference() {
        union() {
            square([W, zc]);
            translate([W / 2, zc]) circle(r = W / 2);
        }
        translate([foot_w, -1]) square([W - 2 * foot_w, kick + 1]);   // gap between the feet
    }
}

module openings2d() {
    for (i = [0 : shelves - 1])
        translate([wall, kick + board + i * (open_h + board)]) square([in_w, open_h]);
    translate([wall, nook_z0]) square([in_w, nook]);
    intersection() {   // arched top of the nook
        translate([W / 2, zc]) circle(r = W / 2 - wall);
        translate([0, zc]) square([W, W]);
    }
}

linear_extrude(back) outline2d();
translate([0, 0, back])
    linear_extrude(d_open) difference() { outline2d(); openings2d(); }
