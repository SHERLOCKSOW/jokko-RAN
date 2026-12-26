#!/bin/sh
# Fabrique le paquet .deb à partir du dossier produit par « npm run dist ».
# Sous Ubuntu 24.04, il est préférable à l'AppImage : le bac à sable de Chromium y demande
# un droit que seule une installation système peut donner.
set -eu
cd "$(dirname "$0")"
VERSION=$(node -p "require('./package.json').version")
SOURCE=${1:-dist/linux-unpacked}
P=$(mktemp -d)
trap 'rm -rf "$P"' EXIT
chmod 755 "$P"
mkdir -p "$P/DEBIAN" "$P/opt/jokko-ran" "$P/usr/bin" "$P/usr/share/applications" "$P/usr/share/icons/hicolor/512x512/apps"
cp -a "$SOURCE/." "$P/opt/jokko-ran/"
cp build/icon.png "$P/usr/share/icons/hicolor/512x512/apps/jokko-ran.png"
ln -s /opt/jokko-ran/jokko-ran "$P/usr/bin/jokko-ran"
cat > "$P/usr/share/applications/jokko-ran.desktop" <<FIN
[Desktop Entry]
Type=Application
Name=Jokko RAN
Comment=Planification de l'interface radio des réseaux LTE
Exec=/opt/jokko-ran/jokko-ran %U
Icon=jokko-ran
Categories=Science;Engineering;
Terminal=false
FIN
cat > "$P/DEBIAN/control" <<FIN
Package: jokko-ran
Version: $VERSION
Architecture: amd64
Maintainer: Jokko RAN
Installed-Size: $(du -sk "$P/opt" | cut -f1)
Depends: libgtk-3-0t64 | libgtk-3-0, libnss3, libasound2t64 | libasound2, libgbm1, libxss1
Section: science
Priority: optional
Description: Planification de l'interface radio des réseaux LTE
 Placement de sites, couverture, capacité, fréquences, PCI et simulation.
FIN
printf '#!/bin/sh\nset -e\nchown root:root /opt/jokko-ran/chrome-sandbox\nchmod 4755 /opt/jokko-ran/chrome-sandbox\n' > "$P/DEBIAN/postinst"
chmod 755 "$P/DEBIAN/postinst"
dpkg-deb --root-owner-group -Zxz --build "$P" "dist/jokko-ran-$VERSION-linux-amd64.deb"
