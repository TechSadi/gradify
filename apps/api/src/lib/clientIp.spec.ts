import { clientIp } from './clientIp';

const SOCKET = '10.0.0.1';

describe('clientIp', () => {
  it('ignores the header with 0 hops: nothing in front of the API is trusted', () => {
    expect(clientIp(SOCKET, '203.0.113.7', 0)).toBe(SOCKET);
  });

  it('takes the address the last proxy saw with 1 hop', () => {
    expect(clientIp(SOCKET, '203.0.113.7', 1)).toBe('203.0.113.7');
  });

  it('is not fooled by addresses the client put in the header itself', () => {
    // The proxy appends the real address: everything left of it came from the client.
    expect(clientIp(SOCKET, '1.1.1.1, 2.2.2.2, 203.0.113.7', 1)).toBe('203.0.113.7');
  });

  it('counts the hops from the right', () => {
    expect(clientIp(SOCKET, '1.1.1.1, 203.0.113.7, 10.0.0.2', 2)).toBe('203.0.113.7');
  });

  it('stops at the leftmost address when there are fewer than the hops', () => {
    expect(clientIp(SOCKET, '203.0.113.7', 5)).toBe('203.0.113.7');
  });

  it.each([undefined, '', ' , ,'])('uses the connection’s address for the header %j', (header) => {
    expect(clientIp(SOCKET, header, 1)).toBe(SOCKET);
  });

  it('reads a repeated header and odd spacing like one list', () => {
    expect(clientIp(SOCKET, ['1.1.1.1', ' 203.0.113.7 '], 1)).toBe('203.0.113.7');
    expect(clientIp(SOCKET, '1.1.1.1,203.0.113.7,', 1)).toBe('203.0.113.7');
  });
});
