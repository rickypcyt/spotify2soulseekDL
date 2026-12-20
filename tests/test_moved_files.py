from backend.moved_files import MovedFiles


def test_file_move_is_followed():
    moved = MovedFiles()
    moved.record_file("downloads", "A/song.mp3", "B/song.mp3")
    assert moved.resolve("downloads", "A/song.mp3") == "B/song.mp3"
    assert moved.resolve("downloads", "a/SONG.mp3") == "B/song.mp3"
    assert moved.resolve("downloads", "C/other.mp3") is None


def test_chained_moves_and_preview_save():
    moved = MovedFiles()
    moved.record_file("previews", "track.flac", "Mix/track.flac")
    moved.record_file("downloads", "Mix/track.flac", "Chill/track.flac")
    assert moved.resolve("previews", "track.flac") == "Chill/track.flac"


def test_folder_rename_moves_its_files():
    moved = MovedFiles()
    moved.record_folder("House", "Deep House")
    assert moved.resolve("downloads", "House/sub/a.mp3") == "Deep House/sub/a.mp3"
    assert moved.resolve("downloads", "Housework/a.mp3") is None


def test_move_back_does_not_loop():
    moved = MovedFiles()
    moved.record_file("downloads", "A/x.mp3", "B/x.mp3")
    moved.record_file("downloads", "B/x.mp3", "A/x.mp3")
    assert moved.resolve("downloads", "A/x.mp3") in {"A/x.mp3", "B/x.mp3"}
