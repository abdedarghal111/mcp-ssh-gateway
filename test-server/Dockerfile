# Servidor SSH de pruebas para los tests de integración (pnpm test:integration).
# Usuario «tester» con contraseña y sudo que la pide, igual que un servidor real.
# Solo para pruebas: las credenciales son fijas y públicas.
FROM debian:bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends openssh-server sudo bash git \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /run/sshd

RUN useradd -m -s /bin/bash tester \
    && echo 'tester:tester-pass' | chpasswd \
    && echo 'tester ALL=(ALL) ALL' > /etc/sudoers.d/tester \
    && chmod 440 /etc/sudoers.d/tester \
    && printf 'PasswordAuthentication yes\nPermitRootLogin no\n' > /etc/ssh/sshd_config.d/test.conf

EXPOSE 22
CMD ["/usr/sbin/sshd", "-D", "-e"]
