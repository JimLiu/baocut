#!/usr/bin/env bash
# Builds the eSpeak NG component BaoCut downloads for audio.cpp voices (macOS arm64). See README.md next to this file.
#
#   build-macos.sh <espeak-ng-1.52.0.tar.gz> <output directory> <codesign identity>
#
# The identity must belong to the same Apple team that signs the audio.cpp engine in BaoCut.app: the engine runs with the
# hardened runtime and library validation, so it only loads libraries from its own team.
set -euo pipefail

VERSION=1.52.0
SOURCE_SHA256=bb4338102ff3b49a81423da8a1a158b420124b055b60fa76cfb4b18677130a23
NAME="espeak-ng-$VERSION-darwin-arm64"

[ $# -eq 3 ] || { echo "usage: $0 <espeak-ng-$VERSION.tar.gz> <output directory> <codesign identity>" >&2; exit 2; }
source_archive=$1
out=$2
identity=$3

echo "$SOURCE_SHA256  $source_archive" | shasum -a 256 -c - >/dev/null || { echo "source archive does not match the expected sha256" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/src" "$work/build" "$work/pack" "$out"
tar -xzf "$source_archive" -C "$work/src" --strip-components 1

# 1.52.0 downloads the Sonic sources at configure time even with USE_LIBSONIC=OFF; make it respect the option.
perl -0pi -e 's/else\(\)\n  FetchContent_Declare\(sonic-git/elseif(USE_LIBSONIC)\n  FetchContent_Declare(sonic-git/ or die "sonic patch did not apply\n"' "$work/src/cmake/deps.cmake"

# Only text-to-phoneme conversion is needed: no audio output, no MBROLA, Klatt or Sonic. The library keeps no build path
# (PATH_ESPEAK_DATA points at /usr/local); BaoCut always passes the data directory explicitly.
cmake -S "$work/src" -B "$work/build" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
  -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0 -DCMAKE_INSTALL_PREFIX=/usr/local \
  -DBUILD_SHARED_LIBS=ON -DBUILD_TESTING=OFF -DESPEAK_BUILD_MANPAGES=OFF \
  -DUSE_ASYNC=OFF -DUSE_LIBSONIC=OFF -DUSE_LIBPCAUDIO=OFF -DUSE_MBROLA=OFF -DUSE_SPEECHPLAYER=OFF
cmake --build "$work/build" --target data --parallel 6

pack="$work/pack"
cp "$work/build/src/libespeak-ng/libespeak-ng.$VERSION.dylib" "$pack/libespeak-ng.dylib"
cp -R "$work/build/espeak-ng-data" "$pack/espeak-ng-data"
cp "$work/src/COPYING" "$work/src/COPYING.APACHE" "$work/src/COPYING.BSD2" "$work/src/COPYING.UCD" "$pack/"
strip -x "$pack/libespeak-ng.dylib"
install_name_tool -id @rpath/libespeak-ng.dylib "$pack/libespeak-ng.dylib" 2>/dev/null
codesign --force --timestamp --options runtime --sign "$identity" "$pack/libespeak-ng.dylib"
codesign --verify --strict "$pack/libespeak-ng.dylib"

archive="$out/$NAME.tar.gz"
(cd "$pack" && find . -type f | LC_ALL=C sort | COPYFILE_DISABLE=1 tar --no-xattrs --no-mac-metadata --uid 0 --gid 0 --uname root --gname wheel -cf - -T -) | gzip -9n > "$archive"
echo "$(stat -f %z "$archive")  $(shasum -a 256 "$archive" | cut -d' ' -f1)  $archive"
