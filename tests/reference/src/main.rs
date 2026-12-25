// Prints the packets that the reference crate (vex-cdc) produces, as JSON.
// tests/reference/packets.json is the output of `cargo run` in this folder.
use vex_cdc::{
    Decode, Encode, VEX_CRC16,
    cdc::{SystemVersionPacket, SystemVersionReplyPacket},
    cdc2::controller::{
        CompetitionControlPacket, CompetitionControlPayload, CompetitionControlReplyPacket, MatchMode,
    },
};

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn encode(packet: impl Encode) -> String {
    let mut data = vec![0; packet.size()];
    packet.encode(&mut data);
    hex(&data)
}

// A reply as the device sends it. The reference only decodes replies, so build one and check that
// the reference accepts it.
fn reply(ack: u8) -> Vec<u8> {
    let mut data = vec![0xaa, 0x55, 0x58, 0x04, 0xc1, ack];
    let crc = VEX_CRC16.checksum(&data);
    data.extend(crc.to_be_bytes());
    data
}

fn main() {
    let times = [0u32, 1, 15, 30, 60, 90, 105, 127, 128, 255, 256, 300, 3599, 65535, 65536, u32::MAX];
    let modes = [
        ("driver", MatchMode::Driver),
        ("autonomous", MatchMode::Auto),
        ("disabled", MatchMode::Disabled),
    ];
    println!("{{\n  \"source\": \"vex-cdc 0.1.1\",\n  \"competitionControl\": [");
    let mut lines = vec![];
    for (name, match_mode) in modes {
        for match_time in times {
            let bytes = encode(CompetitionControlPacket::new(CompetitionControlPayload { match_mode, match_time }));
            lines.push(format!("    {{ \"mode\": \"{name}\", \"seconds\": {match_time}, \"bytes\": \"{bytes}\" }}"));
        }
    }
    println!("{}\n  ],", lines.join(",\n"));
    println!("  \"systemVersion\": \"{}\",", encode(SystemVersionPacket::new(())));

    let ok = reply(0x76);
    let decoded = CompetitionControlReplyPacket::decode(&mut ok.as_slice()).expect("ACK reply decodes");
    assert!(decoded.payload.is_ok());
    let nack = reply(0xff);
    let decoded = CompetitionControlReplyPacket::decode(&mut nack.as_slice()).expect("NACK reply decodes");
    assert!(decoded.payload.is_err());
    let mut bad = ok.clone();
    bad[5] ^= 1;
    assert!(CompetitionControlReplyPacket::decode(&mut bad.as_slice()).is_err());
    println!("  \"replies\": {{ \"ack\": \"{}\", \"nack\": \"{}\", \"badChecksum\": \"{}\" }},", hex(&ok), hex(&nack), hex(&bad));

    // header, command, size, version (4), product (2), flags
    let version = [0xaa, 0x55, 0xa4, 0x07, 1, 1, 5, 0, 0x00, 0x11, 0b10];
    let decoded = SystemVersionReplyPacket::decode(&mut version.as_slice()).expect("version reply decodes");
    println!(
        "  \"controllerVersion\": {{ \"bytes\": \"{}\", \"product\": \"{:?}\", \"flags\": {} }}\n}}",
        hex(&version), decoded.payload.product_type, decoded.payload.flags.bits()
    );
}
