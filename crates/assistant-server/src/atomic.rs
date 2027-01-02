use std::io;
use std::path::Path;
use std::time::Duration;
use tempfile::NamedTempFile;

/// Replace `path` with a prepared sibling file on a blocking thread.
/// Callers own permissions, serialization and syncing.
///
/// # Errors
/// Returns the final persist error and drops the temporary file.
pub fn persist_atomic(mut file: NamedTempFile, path: &Path) -> io::Result<()> {
    let mut attempt = 0;
    loop {
        let Err(failure) = file.persist(path) else {
            return Ok(());
        };
        let Some(delay) = retry_delay(cfg!(windows), failure.error.raw_os_error(), attempt) else {
            return Err(failure.error);
        };
        attempt += 1;
        file = failure.file;
        std::thread::sleep(delay);
    }
}

// Windows readers may briefly deny access, sharing or locking.
fn retry_delay(windows: bool, code: Option<i32>, attempt: usize) -> Option<Duration> {
    if windows && matches!(code, Some(5 | 32 | 33)) {
        return [20, 40, 80, 160]
            .get(attempt)
            .copied()
            .map(Duration::from_millis);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_transient_windows_errors_retry() {
        for code in [5, 32, 33] {
            for (attempt, ms) in [20, 40, 80, 160].into_iter().enumerate() {
                assert_eq!(
                    retry_delay(true, Some(code), attempt),
                    Some(Duration::from_millis(ms))
                );
            }
            assert_eq!(retry_delay(true, Some(code), 4), None);
            assert_eq!(retry_delay(false, Some(code), 0), None);
        }
        assert_eq!(retry_delay(true, Some(2), 0), None);
        assert_eq!(retry_delay(true, None, 0), None);
    }

    #[test]
    fn failed_replace_cleans_up_temp() {
        let dir = tempfile::tempdir().unwrap();
        let file = NamedTempFile::new_in(dir.path()).unwrap();
        let temp = file.path().to_owned();
        let error = persist_atomic(file, &dir.path().join("missing/file")).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::NotFound);
        assert!(!temp.exists());
    }
}
