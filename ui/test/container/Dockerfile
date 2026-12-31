FROM node@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS node
FROM rust@sha256:ee8a3230f0354f37138a93947f3e75893448215e160623e125340aa2da114b1d

ENV DEBIAN_FRONTEND=noninteractive CARGO_BUILD_JOBS=8
RUN apt-get update && apt-get install -y --no-install-recommends \
    libwebkit2gtk-4.1-dev webkit2gtk-driver libayatana-appindicator3-dev \
    librsvg2-dev libssl-dev pkg-config patchelf ca-certificates git rsync \
    xvfb xauth dbus-x11 openbox xdotool x11-utils imagemagick \
    python3-gi gir1.2-atspi-2.0 at-spi2-core \
    xdg-desktop-portal xdg-desktop-portal-gtk fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && cargo install tauri-driver --version 2.2.0 --locked \
    && useradd --create-home --uid 1000 --shell /bin/bash gui \
    && mkdir -p /work /outputs \
    && chown -R gui:gui /work /outputs /usr/local/cargo
COPY entrypoint.sh desktop-session.sh /opt/gui-test/
RUN chmod +x /opt/gui-test/*.sh
USER gui
WORKDIR /work
ENV HOME=/home/gui CARGO_HOME=/usr/local/cargo CARGO_BUILD_JOBS=8 \
    LIBGL_ALWAYS_SOFTWARE=1 GDK_BACKEND=x11 XDG_CURRENT_DESKTOP=GNOME
ENTRYPOINT ["/opt/gui-test/entrypoint.sh"]
