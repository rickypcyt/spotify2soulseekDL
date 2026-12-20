from backend.bandcamp_service import parse_results


def _item(**extra):
    return {
        "type": "t",
        "id": 229736348,
        "name": "Windowlicker",
        "band_name": "Aphex Twin",
        "album_name": "Windowlicker",
        "item_url_path": "https://aphextwin.bandcamp.com/track/windowlicker",
        "img": "https://f4.bcbits.com/img/2686992647_3.jpg",
        **extra,
    }


def test_parses_tracks_and_albums():
    data = {"auto": {"results": [
        _item(),
        _item(type="a", id=4011878635, name="Syro", album_name=None,
              item_url_path="https://aphextwin.bandcamp.com/album/syro"),
    ]}}
    track, album = parse_results(data, limit=10)
    assert track["id"] == "t229736348"
    assert track["kind"] == "track"
    assert track["channel"] == "Aphex Twin · Windowlicker"
    assert track["thumbnail"].endswith("_3.jpg")
    assert album["kind"] == "album"
    assert album["bandcamp_id"] == 4011878635
    assert album["channel"] == "Aphex Twin"


def test_skips_artists_and_bad_urls_and_respects_limit():
    data = {"auto": {"results": [
        _item(type="b", item_url_path="https://aphextwin.bandcamp.com"),
        _item(item_url_path="javascript:alert(1)"),
        _item(id=1),
        _item(id=2),
    ]}}
    results = parse_results(data, limit=1)
    assert [r["bandcamp_id"] for r in results] == [1]


def test_empty_response():
    assert parse_results({}, limit=5) == []
