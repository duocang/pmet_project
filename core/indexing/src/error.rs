use std::fmt;
use std::path::Path;

/// A user-facing error: bad command line, bad input or failed I/O.
#[derive(Debug)]
pub struct Error(String);

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn new(message: impl Into<String>) -> Self {
        Error(message.into())
    }

    pub fn io(action: &str, path: &Path, cause: std::io::Error) -> Self {
        Error(format!("cannot {action} '{}': {cause}", path.display()))
    }

    pub fn at(path: &Path, line: usize, message: impl fmt::Display) -> Self {
        Error(format!("{}:{line}: {message}", path.display()))
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}
