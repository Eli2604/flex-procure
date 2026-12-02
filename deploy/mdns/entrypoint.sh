#!/bin/sh
# mDNS responder: publishes <MDNS_NAME>.local -> this container's LAN address plus an
# _https._tcp record. Only the LAN interface is used, never a Docker bridge.
set -eu
NAME=${MDNS_NAME:-procure}

lan_interface() {
  # An explicit choice wins; otherwise the first interface whose IPv4 address is not in a
  # Docker-internal range (10.x, 172.16-31.x), i.e. the address the router handed out.
  if [ -n "${MDNS_INTERFACE:-}" ]; then echo "$MDNS_INTERFACE"; return; fi
  ip -o -4 addr show scope global | while read -r _n ifname _f addr _rest; do
    ip4=${addr%/*}
    case "$ip4" in
      10.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) continue ;;
      *) echo "$ifname"; break ;;
    esac
  done
}

IF=""
for _ in 1 2 3 4 5 6 7 8 9 10; do IF=$(lan_interface); [ -n "$IF" ] && break; sleep 2; done
if [ -z "$IF" ]; then
  echo "procure-mdns: no LAN interface (is the web container on the LAN network?); not publishing." >&2
  exec sleep infinity
fi
ADDR=$(ip -o -4 addr show dev "$IF" | awk '{print $4}' | cut -d/ -f1 | head -1)

mkdir -p /etc/avahi/services
rm -f /etc/avahi/services/ssh.service /etc/avahi/services/sftp-ssh.service
cat > /etc/avahi/avahi-daemon.conf <<CONF
[server]
host-name=$NAME
domain-name=local
use-ipv4=yes
use-ipv6=no
allow-interfaces=$IF
enable-dbus=no

[wide-area]
enable-wide-area=no

[publish]
publish-hinfo=no
publish-workstation=no
publish-aaaa-on-ipv4=no

[reflector]
enable-reflector=no
CONF

cat > /etc/avahi/services/procure.service <<SVC
<?xml version="1.0" standalone='no'?>
<!DOCTYPE service-group SYSTEM "avahi-service.dtd">
<service-group>
  <name>FleX Procure</name>
  <service><type>_https._tcp</type><port>443</port><txt-record>path=/</txt-record></service>
</service-group>
SVC

echo "procure-mdns: publishing $NAME.local -> $ADDR on $IF"
exec avahi-daemon --no-drop-root --no-chroot --no-rlimits -f /etc/avahi/avahi-daemon.conf
