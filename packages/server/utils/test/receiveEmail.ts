import { type AddressInfo, createServer, type Socket } from 'node:net';

import { onTestFinished } from 'vitest';

export interface ReceivedEmail {
  /**
   * The number of connections the client has closed.
   */
  closed: number;

  /**
   * The envelope senders, one per email.
   */
  mailFrom: string[];

  /**
   * The message data received, of all emails.
   */
  message: string;

  /**
   * The port listened on.
   */
  port: number;

  /**
   * The envelope recipients, of all emails.
   */
  rcptTo: string[];
}

/**
 * Listen on 127.0.0.1 for emails delivered over SMTP.
 *
 * The server is closed when the current test finishes.
 *
 * @returns The port listened on, and the envelopes and message data received so far.
 */
export async function receiveEmail(): Promise<ReceivedEmail> {
  const smtp: ReceivedEmail = { closed: 0, mailFrom: [], message: '', port: 0, rcptTo: [] };
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    let receivingData = false;
    socket.on('close', () => {
      smtp.closed += 1;
    });
    socket.write('220 localhost ESMTP\r\n');
    socket.on('data', (chunk) => {
      if (receivingData) {
        smtp.message += chunk;
        if (smtp.message.endsWith('\r\n.\r\n')) {
          receivingData = false;
          socket.write('250 OK\r\n');
        }
        return;
      }
      const command = String(chunk);
      const address = command.slice(command.indexOf('<') + 1, command.lastIndexOf('>'));
      switch (command.slice(0, 4).toUpperCase()) {
        case 'EHLO':
          socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
          break;
        case 'AUTH':
          socket.write('235 OK\r\n');
          break;
        case 'MAIL':
          smtp.mailFrom.push(address);
          socket.write('250 OK\r\n');
          break;
        case 'RCPT':
          smtp.rcptTo.push(address);
          socket.write('250 OK\r\n');
          break;
        case 'DATA':
          receivingData = true;
          socket.write('354 OK\r\n');
          break;
        default:
          socket.write('250 OK\r\n');
      }
    });
  });
  onTestFinished(() => {
    for (const socket of sockets) {
      socket.destroy();
    }
    server.close();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  smtp.port = (server.address() as AddressInfo).port;
  return smtp;
}
