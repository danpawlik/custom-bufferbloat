package main

import (
	"context"
	"net"
	"testing"
)

func TestStartUDPFailsWhenPortIsBusy(t *testing.T) {
	pc, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer pc.Close()
	if _, err := startUDP(context.Background(), pc.LocalAddr().String()); err == nil {
		t.Fatal("busy UDP port accepted")
	}
}
