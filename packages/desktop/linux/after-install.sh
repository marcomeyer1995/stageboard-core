#!/bin/bash
# electron-builder's own after-install (app-builder-lib/templates/linux/after-install.tpl, 26.18.1), plus the Headless Host (#1084)
# at the end. A custom script replaces the template, so its steps are kept here.

if type update-alternatives >/dev/null 2>&1; then
    # Remove previous link if it doesn't use update-alternatives
    if [ -L '/usr/bin/stageboard' -a -e '/usr/bin/stageboard' -a "`readlink '/usr/bin/stageboard'`" != '/etc/alternatives/stageboard' ]; then
        rm -f '/usr/bin/stageboard'
    fi
    update-alternatives --install '/usr/bin/stageboard' 'stageboard' '/opt/StageBoard/stageboard' 100 || ln -sf '/opt/StageBoard/stageboard' '/usr/bin/stageboard'
else
    ln -sf '/opt/StageBoard/stageboard' '/usr/bin/stageboard'
fi

# Check if user namespaces are supported by the kernel and working with a quick test:
if ! { [[ -L /proc/self/ns/user ]] && unshare --user true; }; then
    # Use SUID chrome-sandbox only on systems without user namespaces:
    chmod 4755 '/opt/StageBoard/chrome-sandbox' || true
else
    chmod 0755 '/opt/StageBoard/chrome-sandbox' || true
fi

if hash update-mime-database 2>/dev/null; then
    update-mime-database /usr/share/mime || true
fi

if hash update-desktop-database 2>/dev/null; then
    update-desktop-database /usr/share/applications || true
fi

# Install apparmor profile. (Ubuntu 24+)
# First check if the version of AppArmor running on the device supports our profile.
# This is in order to keep backwards compatibility with Ubuntu 22.04 which does not support abi/4.0.
# In that case, we just skip installing the profile since the app runs fine without it on 22.04.
#
# Those apparmor_parser flags are akin to performing a dry run of loading a profile.
# https://wiki.debian.org/AppArmor/HowToUse#Dumping_profiles
#
# Unfortunately, at the moment AppArmor doesn't have a good story for backwards compatibility.
# https://askubuntu.com/questions/1517272/writing-a-backwards-compatible-apparmor-profile
if apparmor_status --enabled > /dev/null 2>&1; then
  APPARMOR_PROFILE_SOURCE='/opt/StageBoard/resources/apparmor-profile'
  APPARMOR_PROFILE_TARGET='/etc/apparmor.d/stageboard'
  if apparmor_parser --skip-kernel-load --debug "$APPARMOR_PROFILE_SOURCE" > /dev/null 2>&1; then
    cp -f "$APPARMOR_PROFILE_SOURCE" "$APPARMOR_PROFILE_TARGET"

    # Updating the current AppArmor profile is not possible and probably not meaningful in a chroot'ed environment.
    # Use cases are for example environments where images for clients are maintained.
    # There, AppArmor might correctly be installed, but live updating makes no sense.
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      # Extra flags taken from dh_apparmor:
      # > By using '-W -T' we ensure that any abstraction updates are also pulled in.
      # https://wiki.debian.org/AppArmor/Contribute/FirstTimeProfileImport
      apparmor_parser --replace --write-cache --skip-read-cache "$APPARMOR_PROFILE_TARGET"
    fi
  else
    echo "Skipping the installation of the AppArmor profile as this version of AppArmor does not seem to support the bundled profile"
  fi
fi

# The Headless Host (#1084): the command and the systemd unit. Installed, not enabled - a desktop machine runs the app with its window;
# a box without a screen turns the host on with: systemctl enable --now stageboard
ln -sf '/opt/StageBoard/stageboard-headless' '/usr/bin/stageboard-headless'
install -m 0644 '/opt/StageBoard/stageboard.service' '/lib/systemd/system/stageboard.service'
if hash systemctl 2>/dev/null && [ -d /run/systemd/system ]; then
    systemctl daemon-reload || true
    # An enabled host picks up the new version.
    if systemctl is-enabled --quiet stageboard 2>/dev/null; then systemctl restart stageboard || true; fi
fi
