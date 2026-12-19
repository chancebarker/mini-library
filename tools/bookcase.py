"""Arched mini bookcase for twelve mini books (two shelves of six) plus an arched nook.

Writes a binary STL that is already laid on its back for printing: the back panel is on
the build plate and every wall rises straight up, so no supports are needed.

    python3 tools/bookcase.py files/mini-library-bookcase.stl

Only the Python standard library is used. All sizes are in millimetres.
"""
import math
import struct
import sys

# --- what the bookcase has to hold ---
BOOK_T, BOOK_D, BOOK_H = 11.0, 28.0, 43.0   # a mini book with its paper cover on
PER_SHELF = 6

# --- design ---
WALL = 2.4            # side walls and arch ring
BOARD = 2.4           # shelf boards
BACK = 1.6            # back panel
SIDE_ROOM = 6.0       # spare width per shelf, so books can lean
HEAD_ROOM = 4.0       # space above a standing book
DEPTH_ROOM = 3.0      # space behind a book
NOOK = 22.0           # straight part of the arched nook before the arch starts
FOOT_W, KICK = 7.0, 5.0   # feet at the corners, and the gap between them
ARC_SEGMENTS = 72      # must be even, so each arch has a point at its very top

IN_W = PER_SHELF * BOOK_T + SIDE_ROOM          # 72
OPEN_H = BOOK_H + HEAD_ROOM                    # 47
W = IN_W + 2 * WALL                            # 76.8
D_OPEN = BOOK_D + DEPTH_ROOM                   # 31: how deep the shelves are
D = D_OPEN + BACK                              # 32.6: overall depth

# shelf openings, bottom to top (x0, z0, x1, z1)
z = KICK + BOARD
openings = []
for _ in range(2):
    openings.append((WALL, z, W - WALL, z + OPEN_H))
    z += OPEN_H + BOARD
NOOK_Z0 = z                    # nook floor
ZC = NOOK_Z0 + NOOK            # centre of both arches
R_OUT = W / 2
R_IN = W / 2 - WALL
HEIGHT = ZC + R_OUT


def arc(r, a0, a1, n, cx=W / 2, cz=ZC):
    """Points on a circle from angle a0 to a1 (degrees), both ends excluded."""
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cz + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(1, n)]


MID = W / 2

# Outline seen from the front, counter-clockwise, with the gap between the feet.
# Every horizontal edge that crosses the middle gets a point there, because the front
# face is built as two halves that meet on the line x = MID.
outline = ([(0, 0), (FOOT_W, 0), (FOOT_W, KICK), (MID, KICK), (W - FOOT_W, KICK), (W - FOOT_W, 0), (W, 0), (W, ZC)]
           + arc(R_OUT, 0, 180, ARC_SEGMENTS) + [(0, ZC)])

# Openings, each counter-clockwise starting at its bottom-left corner.
holes = [[(x0, z0), (MID, z0), (x1, z0), (x1, z1), (MID, z1), (x0, z1)] for x0, z0, x1, z1 in openings]
holes.append([(WALL, NOOK_Z0), (MID, NOOK_Z0), (W - WALL, NOOK_Z0), (W - WALL, ZC)]
             + arc(R_IN, 0, 180, ARC_SEGMENTS) + [(WALL, ZC)])

# Left half of the front face as one simple polygon (counter-clockwise): the openings
# become notches cut into it, so it has no holes.
n2 = ARC_SEGMENTS // 2
left_half = [(MID, ZC + R_OUT)] + arc(R_OUT, 90, 180, n2) + [(0, ZC), (0, 0), (FOOT_W, 0), (FOOT_W, KICK), (MID, KICK)]
for x0, z0, x1, z1 in openings:
    left_half += [(MID, z0), (x0, z0), (x0, z1), (MID, z1)]
left_half += [(MID, NOOK_Z0), (WALL, NOOK_Z0), (WALL, ZC)] + arc(R_IN, 180, 90, n2) + [(MID, ZC + R_IN)]
# The right half is its mirror image, reversed to stay counter-clockwise.
right_half = [(W - x, z) for x, z in reversed(left_half)]


def area(poly):
    return sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(poly, poly[1:] + poly[:1])) / 2


def cross(o, a, b):
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def inside_tri(p, a, b, c):
    return cross(a, b, p) > 1e-9 and cross(b, c, p) > 1e-9 and cross(c, a, p) > 1e-9


def earclip(poly):
    """Triangulate a simple counter-clockwise polygon (it may repeat bridge points)."""
    idx = list(range(len(poly)))
    tris = []
    guard = 0
    while len(idx) > 3:
        guard += 1
        if guard > 100000:
            raise RuntimeError("triangulation got stuck")
        for k in range(len(idx)):
            i0, i1, i2 = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            a, b, c = poly[i0], poly[i1], poly[i2]
            if cross(a, b, c) <= 1e-9:
                continue
            if any(inside_tri(poly[j], a, b, c) for j in idx
                   if j not in (i0, i1, i2) and poly[j] not in (a, b, c)):
                continue
            tris.append((a, b, c))
            idx.pop(k)
            break
        else:
            raise RuntimeError("no ear found")
    tris.append(tuple(poly[i] for i in idx))
    return tris


def front_face():
    return earclip(left_half) + earclip(right_half)


facets = []


def add(a, b, c):
    facets.append((a, b, c))


def to_print(p):
    """Model (x, y, z) with y = depth from the front -> lying on its back, front facing up."""
    x, y, z = p
    return (x, z, D - y)


# front face (y = 0): outline minus the openings, facing -y
for a, b, c in front_face():
    add((a[0], 0, a[1]), (b[0], 0, b[1]), (c[0], 0, c[1]))
# back face (y = D): the whole outline, facing +y
for a, b, c in earclip(outline):
    add((a[0], D, a[1]), (c[0], D, c[1]), (b[0], D, b[1]))
# inside of the back panel at the bottom of each opening (y = D_OPEN), facing -y
for h in holes:
    for a, b, c in earclip(h):
        add((a[0], D_OPEN, a[1]), (b[0], D_OPEN, b[1]), (c[0], D_OPEN, c[1]))
# outside walls, full depth
for p, q in zip(outline, outline[1:] + outline[:1]):
    add((p[0], 0, p[1]), (q[0], D, q[1]), (q[0], 0, q[1]))
    add((p[0], 0, p[1]), (p[0], D, p[1]), (q[0], D, q[1]))
# opening walls, from the front to the back panel
for h in holes:
    for p, q in zip(h, h[1:] + h[:1]):
        add((p[0], 0, p[1]), (q[0], 0, q[1]), (q[0], D_OPEN, q[1]))
        add((p[0], 0, p[1]), (q[0], D_OPEN, q[1]), (p[0], D_OPEN, p[1]))


def normal(a, b, c):
    u = [b[i] - a[i] for i in range(3)]
    v = [c[i] - a[i] for i in range(3)]
    n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    m = math.sqrt(sum(t * t for t in n)) or 1
    return tuple(t / m for t in n)


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "mini-library-bookcase.stl"
    # sanity check: the front face triangles must cover exactly the outline minus the openings
    front = sum(abs(cross(*t)) / 2 for t in front_face())
    expect = area(outline) - sum(area(h) for h in holes)
    assert abs(front - expect) < 1e-6, (front, expect)
    with open(out, "wb") as f:
        f.write(b"Mini Library arched bookcase".ljust(80, b" "))
        f.write(struct.pack("<I", len(facets)))
        for a, b, c in facets:
            a, b, c = to_print(a), to_print(b), to_print(c)
            f.write(struct.pack("<12fH", *normal(a, b, c), *a, *b, *c, 0))
    print(f"wrote {out}: {len(facets)} triangles")
    print(f"size: {W:.1f} wide x {HEIGHT:.1f} tall x {D:.1f} deep mm")
    print(f"each shelf opening: {IN_W:.1f} wide x {OPEN_H:.1f} tall x {D_OPEN:.1f} deep; nook {IN_W:.1f} wide x {NOOK + R_IN:.1f} tall at the centre")
