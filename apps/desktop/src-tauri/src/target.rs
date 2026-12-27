//! What an address of the site shows: which tool, and for which game.

use tauri::Url;

/// The folders of the site; the hub is its root.
const TOOLS: [&str; 5] = ["pixel", "levels", "packer", "piskel", "docs"];
pub const HUB: &str = "hub";
/// The tools that keep work, which a game's session brings back.
pub const WORK_TOOLS: [&str; 4] = ["pixel", "levels", "packer", "piskel"];

/// One window shows one of these: two windows of a tool for the same game
/// would keep their unsaved work in the same place.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Target {
    pub tool: &'static str,
    pub game: Option<String>,
}

impl Target {
    /// The start window: the hub without a game.
    pub fn hub() -> Self {
        Target {
            tool: HUB,
            game: None,
        }
    }

    pub fn of(url: &Url) -> Self {
        let folder = url.path().trim_start_matches('/').split('/').next();
        let tool = TOOLS
            .into_iter()
            .find(|t| Some(*t) == folder)
            .unwrap_or(HUB);
        let game = url
            .query_pairs()
            .find(|(key, value)| key == "game" && !value.trim().is_empty())
            .map(|(_, value)| value.trim().to_string());
        Target {
            tool,
            game: game.filter(|_| tool != "docs"),
        }
    }

    /// A window label (letters, digits, `-` and `_`), which also remembers its size and place.
    pub fn label(&self) -> String {
        let mut label = self.tool.to_string();
        if let Some(game) = &self.game {
            label.push('-');
            for c in game.chars() {
                if c.is_ascii_alphanumeric() {
                    label.push(c);
                } else {
                    label.push_str(&format!("_{:x}_", c as u32));
                }
            }
        }
        label
    }
}

/// Whether the address asks for something to be opened (a project, a file, a
/// manual page), and not only for the tool.
pub fn asks_to_open(url: &Url) -> bool {
    url.fragment().is_some_and(|f| !f.is_empty()) || url.query_pairs().any(|(key, _)| key != "game")
}

/// The address inside the site: `pixel/?game=x`.
pub fn site_path(url: &Url) -> String {
    let mut path = url.path().trim_start_matches('/').to_string();
    if let Some(query) = url.query() {
        path.push('?');
        path.push_str(query);
    }
    if let Some(fragment) = url.fragment() {
        path.push('#');
        path.push_str(fragment);
    }
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(path: &str) -> Url {
        Url::parse("http://tauri.localhost/")
            .unwrap()
            .join(path)
            .unwrap()
    }

    #[test]
    fn an_address_names_its_tool_and_game() {
        assert_eq!(Target::of(&url("")), Target::hub());
        assert_eq!(Target::of(&url("index.html")), Target::hub());
        assert_eq!(
            Target::of(&url("pixel/")),
            Target {
                tool: "pixel",
                game: None
            }
        );
        let game = Target::of(&url("packer/?new=blank&game=arcade+maze+lab"));
        assert_eq!(
            game,
            Target {
                tool: "packer",
                game: Some("arcade maze lab".into())
            }
        );
        let studio = Target::of(&url("?game=maze"));
        assert_eq!((studio.tool, studio.game.as_deref()), (HUB, Some("maze")));
        assert_eq!(Target::of(&url("pixel/?game=")).game, None);
        assert_eq!(Target::of(&url("docs/?game=x#pixel/tour")).game, None);
    }

    #[test]
    fn labels_are_valid_and_differ_per_game() {
        let label = |path| Target::of(&url(path)).label();
        assert_eq!(label("pixel/"), "pixel");
        assert_eq!(label("pixel/?game=a+b"), "pixel-a_20_b");
        assert_ne!(label("pixel/?game=a+b"), label("pixel/?game=a_b"));
    }

    #[test]
    fn only_requests_reload_an_open_window() {
        assert!(!asks_to_open(&url("pixel/?game=x")));
        assert!(asks_to_open(&url("pixel/?game=x&project=1")));
        assert!(asks_to_open(&url("docs/#pixel/tour")));
        assert_eq!(
            site_path(&url("docs/?a=1#pixel/tour")),
            "docs/?a=1#pixel/tour"
        );
    }
}
