# Announces the web container on the LAN as <MDNS_NAME>.local (mDNS), like the EMS edge
# does, so people open https://procure.local without knowing an address or port.
# Runs in the web container's network namespace (network_mode: service:procure).
FROM alpine:3.20
RUN apk add --no-cache avahi iproute2
COPY entrypoint.sh /entrypoint.sh
RUN chmod 755 /entrypoint.sh
ENTRYPOINT ["/entrypoint.sh"]
