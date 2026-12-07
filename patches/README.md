# patches

patches from the road between ivan's nuclear mobile and sonarium.

## what's here

- `0001` to `0006`: ivan's original local patch stack for nuclear
  mobile, kept for reference. superseded by the delta below
- `sonarium-delta-<date>.patch`: the full diff from nuclear mobile
  v1.1.4 (ivan's 3336c57d, 2026-11-30) to the sonarium master it was
  generated against. binary-safe: includes icons, generated files and
  snapshots, so it applies standalone with nothing else needed

## applying the delta to nuclear mobile

the delta was generated against v1.1.4, which is nuclear mobile's
current head (verified: the two trees are byte-identical). this revision
includes the beta.10 ui pass, plugin icons, download integrity, the media
session lyrics extras and the dual-abi build. from a clean nuclear mobile
checkout on that commit:

```sh
git apply --stat patches/sonarium-delta-2026-12-07.patch   # preview
git apply patches/sonarium-delta-2026-12-07.patch          # apply
git add -A
git commit -m "apply sonarium delta"
```

if your checkout is on a different base, use three-way mode and git
will mark the conflicts instead of refusing:

```sh
git apply --3way patches/sonarium-delta-2026-12-07.patch
```

## pulling the commits instead

sonarium's history contains nuclear mobile's work and then diverges,
so the commits can also be cherry-picked one by one:

```sh
git remote add sonarium https://github.com/sonariumapp/sonarium.git
git fetch sonarium master
git cherry-pick sonarium/master
```

note: commit shas on the sonarium side were rewritten during the
rebrand, so map commits by content, not by sha. the patch file route is
the reliable one.

## regenerating

from the sonarium repo, after meaningful changes:

```sh
git diff --binary 46b56e15 dev > patches/sonarium-delta-$(date +%F).patch
```

46b56e15 is sonarium's side of the v1.1.4 base. its tree is identical
to nuclear mobile's 3336c57d, so the regenerated patch keeps applying
to nuclear mobile until ivan pushes new work.
