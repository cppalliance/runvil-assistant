use base64::{Engine as _, engine::general_purpose::STANDARD};

use super::*;

const PNG: &str =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
// One black pixel encoded as JPEG by the Windows image codec.
const JPEG: &str = "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==";

#[tokio::test]
async fn image_only_turn_admission_and_replay_preserve_original_input() {
    time::timeout(Duration::from_secs(10), async {
        let server = Server::bind().await.unwrap();
        let origin = server.origin();
        let token = server.window_token();
        let address = origin.strip_prefix("http://").unwrap();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
        let mut socket = authenticated_window(address, &origin, &token).await;
        let files = json!([{"kind":"image","data":format!("data:image/png;base64,{PNG}")}]);
        let result = round_trip(&mut socket, json!({
            "kind":"askQueued",
            "input":{"thread":"images","id":"first","model":" ","prompt":"","files":files},
            "remaining":{"text":"Unsent draft","queue":[{"id":"next","text":"Keep this follow-up","plugins":null}]},
        })).await;
        // Image input passed validation; the deliberately absent model fails
        // locally, before any provider request or plugin invocation.
        assert_eq!(result["event"]["kind"], "failed");
        assert_eq!(result["event"]["message"], "Choose a model first.");
        socket.close(None).await.unwrap();
        let (mut socket, _) = rejoin(address, &origin, json!({
            "token":token,"recover":[{"key":{"thread":"images","id":"first"},"seen":0,"restore":true}],
        })).await;
        let restored = resumed(&mut socket).await;
        assert_eq!(restored["restore"]["input"]["prompt"], "");
        assert_eq!(restored["restore"]["input"]["files"], files);
        assert_eq!(restored["restore"]["followUp"], "Unsent draft");
        assert_eq!(restored["restore"]["queue"][0]["text"], "Keep this follow-up");
        assert_eq!(frame(&mut socket).await, result);
        for (id, files, expected) in [
            ("empty", json!([]), "Enter a message first."),
            ("text-only", json!([{"kind":"text","name":"note.txt","text":"Words"}]), "Enter a message first."),
            ("invalid", json!([{"kind":"image","data":"invalid"}]), "Choose a readable PNG or JPEG image."),
        ] {
            let rejected = round_trip(&mut socket, json!({
                "kind":"ask","thread":id,"id":id,"model":" ","prompt":"","files":files,
            })).await;
            assert_eq!(rejected["event"]["message"], expected);
        }
        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
    }).await.unwrap();
}

#[tokio::test]
async fn image_previews_preserve_bytes_and_remain_local() {
    time::timeout(Duration::from_secs(12), async {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        for (name, data) in [("pixel.png", PNG), ("pixel.jpeg", JPEG)] {
            std::fs::write(root.join(name), STANDARD.decode(data).unwrap()).unwrap();
        }
        std::fs::write(root.join("invalid.png"), b"not an image\0").unwrap();
        let mut oversized = STANDARD.decode(PNG).unwrap();
        oversized.resize(4 * 1024 * 1024 + 1, 0);
        std::fs::write(root.join("large.png"), oversized).unwrap();
        std::fs::write(root.join("large.txt"), "a".repeat(1024 * 1024 + 1)).unwrap();
        let server = Server::bind().await.unwrap();
        let origin = server.origin();
        let token = server.window_token();
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(server.serve(async move { stopped.await.unwrap() }));
        let address = origin.strip_prefix("http://").unwrap();
        let mut socket = authenticated_window(address, &origin, &token).await;
        let picked = round_trip(
            &mut socket,
            json!({"kind":"addProject","path":root.to_string_lossy()}),
        )
        .await;
        let project = picked["project"]["id"].as_str().unwrap();
        let original = round_trip(&mut socket, json!({
            "kind":"ask", "thread":"chat", "id":"before", "model":" ", "prompt":"Keep this turn",
        })).await;
        assert_eq!(original["kind"], "turn");
        assert_eq!(original["event"]["kind"], "failed");
        for (name, mime, data) in [("pixel.png", "image/png", PNG), ("pixel.jpeg", "image/jpeg", JPEG)] {
            let preview = round_trip(&mut socket, json!({
                "kind":"previewFile", "id":name, "project":project, "path":format!("/project/{name}"),
            })).await;
            // The first response is content, never a model or permission event.
            assert_eq!(preview, json!({
                "kind":"filePreview", "id":name, "error":null,
                "content":{"kind":"image", "data":format!("data:{mime};base64,{data}")},
            }));
        }
        for (name, expected) in [
            ("invalid.png", Some("Only UTF-8 text, PNG, and JPEG files can be previewed.")),
            ("large.png", Some("Only images up to 4 MiB can be previewed.")),
            ("large.txt", Some("Only text files up to 1 MiB can be previewed.")),
            ("missing.png", None),
        ] {
            let preview = round_trip(&mut socket, json!({
                "kind":"previewFile", "id":name, "project":project, "path":format!("/project/{name}"),
            })).await;
            assert_eq!(preview["kind"], "filePreview");
            assert_eq!(preview["id"], name);
            assert_eq!(preview.get("content"), Some(&Value::Null));
            let error = preview["error"].as_str().unwrap();
            assert_ne!(error, "");
            if let Some(expected) = expected { assert_eq!(error, expected); }
            assert!(!error.contains(temp.path().file_name().unwrap().to_str().unwrap()));
        }
        socket.close(None).await.unwrap();
        let (mut socket, ready) = rejoin(address, &origin, json!({
            "token":token, "recover":[{"key":{"thread":"chat", "id":"before"}, "seen":0}],
        })).await;
        assert_eq!(resumed(&mut socket).await["resume"], json!({"id":"before", "approval":null, "approvalsForTurn":false, "steering":null, "through":1}));
        assert_eq!(ready["approvalsDisabled"], false);
        assert_eq!(frame(&mut socket).await, original);
        stop.send(()).unwrap();
        task.await.unwrap().unwrap();
    }).await.unwrap();
}
